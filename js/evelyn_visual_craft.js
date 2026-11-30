/* evelyn_visual_craft.js - scene-aware, zero-DOM three.js visual craft for Evelyn's code loop.
   Plain ES5, zero dependencies.
     1. Scene-class craft notes (core lighting, space, outdoor, studio) with a pure DataTexture
        glow recipe (never uses document.createElement, so headless Node workers never crash).
     2. VISUAL_SYSTEM prompt that protects strict functional constraints while raising visual craft.
     2b. HIER_PAINT_NOTE: points to evelyn_hier_paint.js (3-pass zero-weight painter, Uint8Array RGBA / DataTexture).
     3. verifySceneVisuals(THREE, scene, camera, opts): deterministic headless scene-graph check:
          - key/ambient lighting ratio and lit materials
          - scene-appropriate atmosphere (space: Points/Sprite, outdoor: FogExp2, studio: no stars/fog forced)
          - Sprite/Points alpha sanity (catches opaque square cards and big square sky blocks)
          - screen-space occlusion check (catches objects stacked directly behind one another)
          - support containment check (catches props floating outside terrain/table XZ bounds)
          - camera NDC viewport framing check */
(function (root) {
  "use strict";

  var RADIAL_DATATEXTURE_SNIPPET =
    "Use THREE.DataTexture (never document.createElement): allocate Uint8Array(64*64*4), for each (x,y) " +
    "compute d=Math.hypot((x-31.5)/31.5,(y-31.5)/31.5), a=Math.max(0,1-d), set RGBA=[255,235,170,Math.round(a*a*255)], " +
    "then new THREE.DataTexture(data,64,64,THREE.RGBAFormat) with needsUpdate=true on SpriteMaterial({map,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}).";

  var THREE_VISUAL_CRAFT_NOTES = [
    {
      shelf: "craft",
      topic: "threejs lighting contrast shading materials headless no dom",
      fullText:
        "Never call document.createElement or access window/document (code runs headless). " +
        "For crisp 3D shading, pair a strong key light (DirectionalLight or PointLight, intensity 2.5 to 4.0; decay=0 on PointLight for large scenes) " +
        "with a weak AmbientLight (intensity <= 0.15 * key) so shadows stay rich. " +
        "Use MeshStandardMaterial or MeshPhysicalMaterial on lit objects; reserve MeshBasicMaterial only for self-lit sources. " +
        "Spread hero objects laterally across the camera view so none hide behind another, and keep every prop inside its ground or table bounds."
    },
    {
      shelf: "craft",
      topic: "threejs space solar planet stars glow sprite datatexture framing",
      fullText:
        "For space/orbit scenes: set a deep dark scene.background (e.g. 0x050814); add a starfield with THREE.Points " +
        "(size <= 0.15, transparent:true, opacity:0.85); for a glowing sun halo, use a THREE.Sprite with a procedural radial THREE.DataTexture " +
        "(never an extra Mesh sphere and never canvas/document): " + RADIAL_DATATEXTURE_SNIPPET + " " +
        "Frame the hero system to fill 55% to 70% of the viewport."
    },
    {
      shelf: "craft",
      topic: "threejs outdoor island landscape terrain trees sky fog framing",
      fullText:
        "For outdoor/island landscapes: use a natural sky scene.background (e.g. 0x87b8de) and add depth with THREE.FogExp2 matching the sky color " +
        "(do NOT add space starfields or large square THREE.Points in daytime skies). " +
        "Clamp every tree, rock, or prop XZ position strictly inside the terrain surface bounds with an inward margin so nothing floats off edges. " +
        "Frame the island to fill 55% to 70% of the viewport."
    },
    {
      shelf: "craft",
      topic: "threejs studio still life table spheres photorealistic materials framing",
      fullText:
        "For studio/tabletop still lifes: use a clean dark or neutral studio scene.background (do NOT add starfields or fog unless requested). " +
        "Arrange hero objects in a wide triangle or staggered arc perpendicular to the camera look direction so every object is fully visible with zero line-of-sight overlap, " +
        "and keep all objects resting cleanly on the table surface inside its bounds. Frame the arrangement to fill 55% to 70% of the viewport."
    }
  ];

  /* Method notes (projection, garments, multi-cam capture). Ideas from public agent posts and Brush;
     no third-party code copied. Appended to craft shelves when building a three.js skill store. */
  var THREE_METHOD_NOTES = [
    {
      shelf: "craft",
      topic: "API card buildScene InstancedMesh SpotLight 0.8B",
      fullText:
        "SIGNATURE CARD — headless three.js r187: function buildScene(THREE){ ... return { scene, camera, update }; } " +
        "update(t) animates from t only. No import/require('three'), no WebGLRenderer, no requestAnimationFrame, no document/window/Date. " +
        "Aspect: use (16/9) not window.innerWidth/innerHeight. " +
        "InstancedMesh: var mesh=new THREE.InstancedMesh(geom, mat, count); var dummy=new THREE.Object3D(); " +
        "dummy.position.set(...); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); mesh.instanceMatrix.needsUpdate=true; " +
        "SpotLight: var sl=new THREE.SpotLight(color, intensity); scene.add(sl); scene.add(sl.target); sl.target.position.set(...); " +
        "DirectionalLight + AmbientLight(<=0.15*key). MeshStandardMaterial/MeshPhysicalMaterial for lit meshes. " +
        "Hierarchy: THREE.Group pivots. Never emit <<<SEARCH inside JS."
    },
    {
      shelf: "craft",
      topic: "threejs mesh projection paint lightmap local texture second uv",
      fullText:
        "For richer look without rebuilding geometry: first block the mesh and apply ordinary local textures, then project a picture onto the mesh " +
        "like a lightmap (second UV set or projective texture matrix from a camera that framed the prop). Bake the projection into a DataTexture or canvas-free " +
        "Uint8Array map when possible. Use a local image the owner already has; do not call a cloud image API from the scene code. " +
        "Props (hand, tool, wall) follow the same path after their meshes exist."
    },
    {
      shelf: "craft",
      topic: "threejs garment clothing shirt shorts dress use existing type reference mesh",
      fullText:
        "Clothes are never invented as a fresh freeform mesh when a garment type already exists. Route shirt, tee, hoodie, shorts, pants, dress, skirt, " +
        "hat and bag requests to the known garment modules and a reference mesh or photo. A from-scratch t-shirt or jean-shorts mesh without a reference " +
        "is refused; ask for the type id and a reference instead. Keep print names with the garment when one exists."
    },
    {
      shelf: "craft",
      topic: "reconstruction multi camera sync frame_seq_no mask traffic splat capture",
      fullText:
        "Multi-camera capture: join views on a shared frame counter (frame_seq_no), never on each file's local frame_index. " +
        "Mask out moving traffic and people before fitting a reconstruction; keep a compressed viewer file separate from the full point cloud. " +
        "Compare the current render to the input camera while training when a trainer supports it. Evelyn stays ES5; a Rust/WebGPU splat trainer stays outside the runtime."
    }
  ];

  /* Craft note for painted textures (sprites, skies, islands, portraits) with no model and no image API.
     Kept OUT of allCraftNotes() on purpose: the shelf count is pinned by the skills tests and the coding corpus. */
  var HIER_PAINT_NOTE = {
    shelf: "craft",
    topic: "procedural texture painter sprite sky island portrait kelvin ao hier_paint hit",
    fullText:
      "For a painted texture without an image model, use js/evelyn_hier_paint.js (EvelynHierPaint): " +
      "pass 1 cuts the picture into coarse semantic regions (sky, sea, face, ...), pass 2 lights them with EvelynPbrMath " +
      "(Kelvin key light plus cavity AO), pass 3 skips the region boundaries so cut edges stay crisp. " +
      "EvelynHierPaint.paint(w, h, { scene: 'island' | 'sprite' | 'portrait', seed, kelvin: 'Gallery Warm' }) returns Uint8Array(w*h*4); " +
      "wrap it with new THREE.DataTexture(data, w, h, THREE.RGBAFormat) and needsUpdate = true (no document.createElement), " +
      "or EvelynHierPaint.toDataTexture(THREE, w, h, opts). Same seed gives the same bytes."
  };

  var VISUAL_SYSTEM =
    "You are a senior graphics engineer and technical artist. " +
    "Obey every API name, object count, and functional constraint strictly. Never access document or window (headless safe). " +
    "Within those constraints, maximize visual quality: strong key-to-ambient contrast, physically based materials, " +
    "scene-appropriate atmosphere (DataTexture radial Sprite glow + fine Points for space; FogExp2 for outdoor landscapes; clean studio lighting for tabletops), " +
    "clean lateral separation with no overlapping/occluded hero objects, props grounded inside terrain/table bounds, and camera framing filling ~55-70% of the viewport. " +
    "Reply with the complete code in one fenced block.";

  function notesForSceneType(sceneType) {
    if (sceneType === "space") return [THREE_VISUAL_CRAFT_NOTES[0], THREE_VISUAL_CRAFT_NOTES[1]];
    if (sceneType === "outdoor") return [THREE_VISUAL_CRAFT_NOTES[0], THREE_VISUAL_CRAFT_NOTES[2]];
    if (sceneType === "studio") return [THREE_VISUAL_CRAFT_NOTES[0], THREE_VISUAL_CRAFT_NOTES[3]];
    return THREE_VISUAL_CRAFT_NOTES;
  }

  /* Heuristic scene-type classifier from task hint or scene background/objects */
  function inferSceneType(scene, opts) {
    if (opts && opts.sceneType) return opts.sceneType;
    var hint = String((opts && opts.taskHint) || "").toLowerCase();
    if (/\b(solar|planet|orbit|space|galaxy|star|nebula|moon)\b/.test(hint)) return "space";
    if (/\b(island|terrain|forest|landscape|mountain|ocean|tree|outdoor|meadow)\b/.test(hint)) return "outdoor";
    if (/\b(still life|table|studio|cube|ceramic|glass|sphere|photo|product)\b/.test(hint)) return "studio";
    if (scene && scene.background && scene.background.isColor) {
      var lum = 0.2126 * scene.background.r + 0.7152 * scene.background.g + 0.0722 * scene.background.b;
      if (lum > 0.28) return "outdoor";
    }
    var hasPoints = false, hasLine = false, hasPhysical = false;
    if (scene && typeof scene.traverse === "function") {
      scene.traverse(function (o) {
        if (o.isPoints) hasPoints = true;
        if (o.isLine || o.isLineLoop) hasLine = true;
        if (o.isMesh && o.material && o.material.isMeshPhysicalMaterial) hasPhysical = true;
      });
    }
    if (hasPhysical) return "studio";
    if (hasPoints && hasLine) return "space";
    return "general";
  }

  function boxDims(b) {
    return {
      x: b.max.x - b.min.x, y: b.max.y - b.min.y, z: b.max.z - b.min.z,
      cx: (b.min.x + b.max.x) * 0.5, cy: (b.min.y + b.max.y) * 0.5, cz: (b.min.z + b.max.z) * 0.5
    };
  }

  /* opts: { sceneType, taskHint, requireAtmosphere, minFill, maxAmbientRatio, checkOcclusion, checkContainment } */
  function verifySceneVisuals(THREE, scene, camera, opts) {
    opts = opts || {};
    var sceneType = inferSceneType(scene, opts);
    var minFill = opts.minFill === undefined ? 0.38 : opts.minFill;
    var maxAmbient = opts.maxAmbientRatio === undefined ? 0.35 : opts.maxAmbientRatio;
    var errors = [];

    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    if (typeof camera.updateProjectionMatrix === "function") camera.updateProjectionMatrix();

    var keyMax = 0, ambientSum = 0, litMeshes = 0, basicMeshes = 0;
    var hasPoints = false, hasSprite = false, hasFog = !!scene.fog;
    var heroBox = new THREE.Box3(), hasHero = false;
    var meshes = [], i, j;

    scene.traverse(function (obj) {
      if (obj.isAmbientLight || obj.isHemisphereLight) {
        ambientSum += (obj.intensity !== undefined ? obj.intensity : 1);
      } else if (obj.isPointLight || obj.isDirectionalLight || obj.isSpotLight) {
        var inten = obj.intensity !== undefined ? obj.intensity : 1;
        if (inten > keyMax) keyMax = inten;
      }

      /* Sprite sanity check: prevent giant opaque rectangle cards */
      if (obj.isSprite) {
        hasSprite = true;
        var sm = obj.material;
        if (!sm || !sm.map || !sm.transparent) {
          errors.push("Visual check: THREE.Sprite lacks a transparent radial texture map (renders as a flat square card); use a procedural THREE.DataTexture with transparent:true and zero alpha at corners.");
        } else if (sm.map.isDataTexture && sm.map.image && sm.map.image.data && sm.map.image.data.length >= 4) {
          var d = sm.map.image.data;
          var cornerAlpha = d[3], cornerLum = d[0] + d[1] + d[2];
          if (cornerAlpha > 36 && !(sm.blending === THREE.AdditiveBlending && cornerLum < 36)) {
            errors.push("Visual check: Sprite DataTexture has non-transparent corners (causes visible square edges); fade alpha to 0 at radius >= 1.");
          }
        }
      }

      /* Points sanity check: prevent giant white square blocks in outdoor skies */
      if (obj.isPoints) {
        hasPoints = true;
        var pm = obj.material;
        if (sceneType === "outdoor" && pm && !pm.map && (pm.size === undefined || pm.size > 0.25)) {
          errors.push("Visual check: outdoor scene uses large untextured THREE.Points (renders as floating square blocks); use THREE.FogExp2 for outdoor depth instead.");
        }
        if (sceneType === "studio") {
          errors.push("Visual check: studio tabletop scene contains a THREE.Points starfield; remove Points and rely on clean studio lighting and shadows.");
        }
      }

      if (obj.isMesh && obj.geometry) {
        var mat = obj.material;
        if (mat) {
          if (mat.isMeshBasicMaterial) basicMeshes++;
          else litMeshes++;
        }
        if (!mat || mat.side !== THREE.BackSide) {
          var mb = new THREE.Box3().setFromObject(obj);
          if (!mb.isEmpty()) {
            heroBox.union(mb);
            hasHero = true;
            meshes.push({ obj: obj, box: mb, dims: boxDims(mb) });
          }
        }
      }
    });

    /* 1. Lighting & material checks */
    if (keyMax <= 0) {
      errors.push("Visual check: scene has no PointLight, DirectionalLight, or SpotLight; add a key light for 3D shading.");
    } else if (ambientSum > keyMax * maxAmbient) {
      errors.push(
        "Visual check: ambient/hemisphere light (" + ambientSum.toFixed(2) +
        ") is too strong compared to key light (" + keyMax.toFixed(2) +
        "); lower ambient to <= 0.15 * key for crisp light/shadow contrast."
      );
    }

    if (litMeshes === 0 && basicMeshes > 0) {
      errors.push("Visual check: all meshes use flat MeshBasicMaterial; use MeshStandardMaterial or MeshPhongMaterial on lit objects.");
    }

    /* 2. Scene-aware atmosphere policy */
    var requireAtmo = opts.requireAtmosphere !== undefined
      ? opts.requireAtmosphere
      : (sceneType === "space" || sceneType === "outdoor");
    var hasAtmosphere = hasPoints || hasSprite || hasFog;
    if (requireAtmo) {
      if (sceneType === "outdoor" && !hasFog) {
        errors.push("Visual check: outdoor scene has no atmospheric depth; add scene.fog = new THREE.FogExp2(skyColor, density).");
      } else if (sceneType !== "outdoor" && !hasAtmosphere) {
        errors.push("Visual check: scene has no atmospheric depth; add a THREE.Points starfield or a radial DataTexture THREE.Sprite glow.");
      }
    }

    /* 3. Classify support surface (table/terrain) vs hero props */
    var heroDims = hasHero ? boxDims(heroBox) : null;
    var support = null, props = [];
    if (heroDims && meshes.length >= 2) {
      var bestArea = 0;
      for (i = 0; i < meshes.length; i++) {
        var md = meshes[i].dims;
        var area = md.x * md.z;
        var wideEnough = md.x >= heroDims.x * 0.55 && md.z >= heroDims.z * 0.55;
        var flatEnough = md.y <= Math.max(md.x, md.z) * 0.45;
        if (wideEnough && flatEnough && area > bestArea) { bestArea = area; support = meshes[i]; }
      }
      for (i = 0; i < meshes.length; i++) {
        if (meshes[i] !== support) props.push(meshes[i]);
      }
    }

    /* 4. Support containment check: catches floating trees or spheres off the table */
    var doContain = opts.checkContainment !== false && support && props.length > 0;
    if (doContain) {
      var sb = support.box, sd = support.dims;
      var tolX = sd.x * 0.04, tolZ = sd.z * 0.04, outside = 0;
      for (i = 0; i < props.length; i++) {
        var pd = props[i].dims;
        /* only check props that are smaller than the support and sit at or above it */
        if (pd.x >= sd.x * 0.85 && pd.z >= sd.z * 0.85) continue;
        if (props[i].box.max.y < sb.min.y) continue;
        if (pd.cx < sb.min.x - tolX || pd.cx > sb.max.x + tolX || pd.cz < sb.min.z - tolZ || pd.cz > sb.max.z + tolZ) {
          outside++;
        }
      }
      if (outside > 0) {
        errors.push("Visual check: " + outside + " object(s) lie outside the ground/table XZ bounds (floating off edges); clamp all prop positions inside the support footprint.");
      }
    }

    /* 5. Screen-space occlusion check: catches hero objects stacked directly behind one another (e.g. still-life spheres) */
    var doOcclude = opts.checkOcclusion === true ||
      (opts.checkOcclusion !== false && sceneType === "studio" && props.length >= 2 && props.length <= 6);
    if (doOcclude) {
      var proj = [];
      for (i = 0; i < props.length; i++) {
        var pBox = props[i].box, pDim = props[i].dims;
        var center = new THREE.Vector3(pDim.cx, pDim.cy, pDim.cz);
        var radius = Math.max(pDim.x, pDim.y, pDim.z) * 0.5;
        if (radius <= 1e-6) continue;
        var cNdc = center.clone().project(camera);
        var camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(radius);
        var edgeNdc = center.clone().add(camRight).project(camera);
        var rNdc = Math.hypot(edgeNdc.x - cNdc.x, edgeNdc.y - cNdc.y);
        proj.push({ x: cNdc.x, y: cNdc.y, r: rNdc });
      }
      var worstOverlap = 0;
      for (i = 0; i < proj.length; i++) {
        for (j = i + 1; j < proj.length; j++) {
          var dist = Math.hypot(proj[i].x - proj[j].x, proj[i].y - proj[j].y);
          var minR = Math.min(proj[i].r, proj[j].r);
          var sumR = proj[i].r + proj[j].r;
          if (minR > 1e-5 && dist < sumR) {
            var frac = (sumR - dist) / (2 * minR);
            if (frac > worstOverlap) worstOverlap = frac;
          }
        }
      }
      if (worstOverlap > 0.45) {
        errors.push("Visual check: hero objects heavily overlap along the camera line of sight (" + Math.round(Math.min(1, worstOverlap) * 100) + "% occlusion); spread objects laterally perpendicular to the camera.");
      }
    }

    /* 6. Camera framing: project the 8 corners of the hero Box3 into NDC [-1, 1] */
    if (hasHero && !heroBox.isEmpty()) {
      var mn = heroBox.min, mx = heroBox.max;
      var corners = [
        new THREE.Vector3(mn.x, mn.y, mn.z), new THREE.Vector3(mn.x, mn.y, mx.z),
        new THREE.Vector3(mn.x, mx.y, mn.z), new THREE.Vector3(mn.x, mx.y, mx.z),
        new THREE.Vector3(mx.x, mn.y, mn.z), new THREE.Vector3(mx.x, mn.y, mx.z),
        new THREE.Vector3(mx.x, mx.y, mn.z), new THREE.Vector3(mx.x, mx.y, mx.z)
      ];
      var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, c;
      for (i = 0; i < corners.length; i++) {
        c = corners[i].project(camera);
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
      var fillW = (Math.min(1, maxX) - Math.max(-1, minX)) / 2;
      var fillH = (Math.min(1, maxY) - Math.max(-1, minY)) / 2;
      var maxFill = Math.max(fillW, fillH);
      if (maxFill < minFill) {
        errors.push(
          "Visual check: hero subject fills only " + Math.round(Math.max(0, maxFill) * 100) +
          "% of viewport; move camera closer so it fills ~55-70%."
        );
      }
    }

    return errors;
  }

  function allCraftNotes() {
    return THREE_VISUAL_CRAFT_NOTES.concat(THREE_METHOD_NOTES);
  }

  function silhouetteContrast(hero, rim) {
    return Math.abs((hero || 0) - (rim || 0));
  }
  function tangentRisk(pos, edge, frame) {
    var d = Math.abs((pos || 0) - (edge || 0));
    return d / Math.max(1, frame || 1) < 0.02;
  }
  function motionEasing(samples) {
    if (!samples || samples.length < 3) return { robotic: false, axisFlip: false };
    var i, v1, v2, flips = 0, flat = 0;
    for (i = 2; i < samples.length; i++) {
      v1 = samples[i - 1] - samples[i - 2];
      v2 = samples[i] - samples[i - 1];
      if (Math.abs(v2 - v1) < 1e-4) flat++;
      if (v1 * v2 < 0 && Math.abs(v1) > 1 && Math.abs(v2) > 1) flips++;
    }
    return { robotic: flat > samples.length * 0.8, axisFlip: flips > 0 };
  }
  function materialCoherence(foreground, background) {
    var toonFg = /toon|unlit|cel/i.test(foreground || "");
    var pbrBg = /pbr|standard|physical/i.test(background || "");
    return { clash: toonFg && pbrBg };
  }
  function garmentNeedsReference(prompt) {
    return /\b(dress|skirt|shirt|jacket|coat|outfit|garment|clothes)\b/i.test(prompt || "");
  }

  var API = {
    RADIAL_DATATEXTURE_SNIPPET: RADIAL_DATATEXTURE_SNIPPET,
    THREE_VISUAL_CRAFT_NOTES: THREE_VISUAL_CRAFT_NOTES,
    THREE_METHOD_NOTES: THREE_METHOD_NOTES,
    HIER_PAINT_NOTE: HIER_PAINT_NOTE,
    allCraftNotes: allCraftNotes,
    VISUAL_SYSTEM: VISUAL_SYSTEM,
    notesForSceneType: notesForSceneType,
    inferSceneType: inferSceneType,
    verifySceneVisuals: verifySceneVisuals,
    silhouetteContrast: silhouetteContrast,
    tangentRisk: tangentRisk,
    motionEasing: motionEasing,
    materialCoherence: materialCoherence,
    garmentNeedsReference: garmentNeedsReference
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynVisualCraft = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
