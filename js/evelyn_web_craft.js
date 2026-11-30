/* evelyn_web_craft.js - general HTML/CSS/JS craft notes and the web-craft skill for Evelyn.
   Plain ES5, zero dependencies. Notes are patterns only: never held-out task solutions
   (web_landing / web_dashboard stay sealed). Pair with js/test/web_tasks.js. */
(function (root) {
  "use strict";

  var WEB_CRAFT_NOTES = [
    {
      shelf: "web",
      topic: "Single file offline HTML CSS JS no network",
      fullText:
        "Ship one self-contained HTML document: put CSS in a <style> tag and JS in a <script> tag in the same file. " +
        "Do not load fonts, scripts, images or APIs from the network (no http(s) URLs, no CDN, no fetch to remote hosts). " +
        "Relative data URLs or inline SVG are fine. Prefer file://-safe code with no module imports."
    },
    {
      shelf: "web",
      topic: "Responsive header nav collapse narrow viewport",
      fullText:
        "A header with brand plus nav links stays in one row on a wide viewport. At a narrow width (around 390 px) collapse " +
        "the links behind a toggle button (hamburger or Menu) using a media query or matchMedia, and keep the toggle keyboard-focusable. " +
        "Avoid fixed widths that force horizontal scroll; prefer max-width, flex-wrap and overflow-x: hidden on the root."
    },
    {
      shelf: "web",
      topic: "Filterable card catalog search categories",
      fullText:
        "A catalog is a grid of cards. Each card carries a category (data-category or a class) and searchable text. " +
        "Category chips or buttons show/hide matching cards; a search input filters by title or body with case-insensitive includes. " +
        "Combine category and search with AND. Hide non-matches with display:none or a hidden class; do not remove nodes if a modal needs them."
    },
    {
      shelf: "web",
      topic: "Modal dialog Escape close focus",
      fullText:
        "A detail modal is a dialog overlay (role=dialog or <dialog>) with a close control. Open on card click; close on the button, " +
        "a backdrop click when appropriate, and the Escape key (keydown listener). Restore focus to the opener when closing. " +
        "Trap or at least move focus into the dialog while open so keyboard users are not stuck."
    },
    {
      shelf: "web",
      topic: "localStorage task list persist reload",
      fullText:
        "Persist a list of items with localStorage.setItem(key, JSON.stringify(items)) after every add, toggle or delete. " +
        "On load, JSON.parse(localStorage.getItem(key) || '[]') and rebuild the DOM. Guard parse errors with try/catch and fall back to []. " +
        "Give each item a stable id so toggle/delete target the right row after reload."
    },
    {
      shelf: "web",
      topic: "Live SVG bar chart from state",
      fullText:
        "Draw bars with SVG <rect> elements sized from the current data array. On every state change, clear the chart group and " +
        "recreate rects (or update attributes) so heights match the values. Use viewBox for scaling; set width/height in user units. " +
        "Avoid Canvas when the checker expects SVG."
    },
    {
      shelf: "web",
      topic: "Light dark theme accessible contrast",
      fullText:
        "Theme with a class or data-theme on <html> or <body> and CSS variables for background and text. A toggle switches light/dark. " +
        "Keep body text contrast strong (dark on light or light on dark); avoid mid-grey on mid-grey. Persist the choice in localStorage if useful."
    },
    {
      shelf: "web",
      topic: "Responsive 16:9 and 9:16 no horizontal overflow",
      fullText:
        "Layouts must work at 1280x720 and at 390x844. Use fluid widths (%, max-width, clamp), avoid min-width larger than the viewport, " +
        "and ensure document.documentElement.scrollWidth <= window.innerWidth after load. Stack columns in the tall frame with flex-direction or grid."
    },
    {
      shelf: "web",
      topic: "API card state render pattern 0.8B",
      fullText:
        "SIGNATURE CARD — state-driven DOM: var state={...}; function render(){ /* rebuild grid/table/KPIs/SVG from state */ } " +
        "After every mutation call save()+render(). Filter: state.query + state.filter compose with AND. " +
        "Modal: detail.showModal() or setAttribute('open'); close on Escape + close button; restore focus. " +
        "Theme: document.documentElement.setAttribute('data-theme', 'light'|'dark') with CSS vars --bg/--fg/--accent. " +
        "Nav: button[aria-expanded] toggles .links.open under @media(max-width:480px). " +
        "Offline: no https:// images — use data:image/svg+xml or inline SVG. Never paste <<<SEARCH markers into HTML/JS."
    },
    {
      shelf: "web",
      topic: "addEventListener not inline onclick IIFE",
      fullText:
        "Bind clicks with element.addEventListener('click', handler) inside the same script scope that defines handler. " +
        "Do not use inline onclick=\"fn()\" when fn lives inside an IIFE — the browser cannot see it and throws ReferenceError. " +
        "Prefer unique const/let names; never redeclare the same const twice in one script."
    },
    {
      shelf: "web",
      topic: "requestAnimationFrame canvas play pause speed",
      fullText:
        "Animate with requestAnimationFrame(loop). Keep a playing boolean and a speed number from an <input type=range>. " +
        "On Pause set playing=false so the next frames redraw the same pose; on Play set playing=true. " +
        "Drive positions from an elapsed-time accumulator (t += dt * speed) rather than Date.now alone so pause freezes the scene. " +
        "A <canvas> 2d context or SVG transforms both work; expose Play/Pause button text that switches between the two labels."
    }
  ];

  var WEB_SYSTEM =
    "You are a careful front-end engineer. Reply with ONE fenced html code block that is a complete offline page " +
    "(HTML with embedded CSS and JS). No external network requests. Prefer accessible controls, responsive layout, and clear state updates.";

  var WEB_CRAFT_SKILL = {
    name: "web-craft",
    description: "Single-file offline HTML/CSS/JS pages: responsive layout, filters, modals, localStorage, SVG charts, themes",
    triggers: ["html", "css", "landing", "dashboard", "localstorage", "svg", "responsive"],
    anchors: ["html", "css", "page", "dashboard", "landing", "modal", "localstorage"],
    effortWithNotes: 0.25, effortNoNotes: 0.45,
    invariants: [
      "Reply with one fenced html block: a single offline file with embedded CSS and JS; no CDN or external network.",
      "Layouts must not horizontal-scroll at about 1280x720 or 390x844; collapse nav on the narrow width.",
      "Interactive state (filters, modal, lists, theme) must be driven by the page's own script and stay usable with keyboard Escape where a dialog is used."
    ],
    records: WEB_CRAFT_NOTES
  };

  var API = {
    WEB_CRAFT_NOTES: WEB_CRAFT_NOTES,
    WEB_SYSTEM: WEB_SYSTEM,
    WEB_CRAFT_SKILL: WEB_CRAFT_SKILL
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynWebCraft = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
