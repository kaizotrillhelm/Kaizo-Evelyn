/* depth4way_router.js
 * Progressive 4-Rung Cinema & ROY3 Capability Router (Zero-Dependency ES5).
 */
(function (root) {
  "use strict";

  function selectCinemaAndModelRung(caps) {
    caps = caps || {};
    var ramMb = caps.ramMb || 512;
    var vramMb = caps.vramMb || 0;
    if (caps.hasDiscreteGpu && vramMb >= 8192 && caps.hasComfyWan) {
      return {
        rung: 4,
        cinemaEngine: "LOCAL_DIFFUSION_CINEMA",
        roy3Format: "ROY3_FULL_LOOPED",
        microSlice: false
      };
    }
    if (caps.hasWebGPU) {
      return {
        rung: 3,
        cinemaEngine: "WEBGPU_HYBRID_PAINTERLY_WEBCODECS",
        roy3Format: "ROY3_FULL_LOOPED",
        microSlice: false
      };
    }
    if (caps.hasWebGL || ramMb >= 512) {
      return {
        rung: 2,
        cinemaEngine: "SOFTWARE_3D_CANVAS_THEATER",
        roy3Format: "ROY3_TERNARY_BASE9",
        microSlice: ramMb < 1024
      };
    }
    return {
      rung: 1,
      cinemaEngine: "SVG_STORYBOOK_KARAOKE",
      roy3Format: "ROY3_MICRO_SLICE",
      microSlice: true
    };
  }

  var API = { selectCinemaAndModelRung: selectCinemaAndModelRung };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynDepth4WayRouter = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
