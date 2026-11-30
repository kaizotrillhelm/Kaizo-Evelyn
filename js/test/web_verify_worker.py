"""web_verify_worker.py - headless Brave (Playwright) checks for Evelyn web tasks.

Usage:
  python web_verify_worker.py <task> [html_path]
  HTML on stdin when html_path is omitted.

Tasks: web_landing, web_dashboard, and ladder rungs web_rung0_hello .. web_rung5_full_animated_site.

Writes the page to a temp file, opens it via file://, blocks network, checks behaviour at
1280x720 and 390x844, prints one JSON line: { ok, errors, viewports, passed, total, evidence }.
Prefer Brave when installed; fall back to Playwright Chromium (channel chrome / default).
"""
from __future__ import print_function

import json
import os
import pathlib
import re
import sys
import tempfile
import time

VIEWPORTS = (
    ("desk_16x9", {"width": 1280, "height": 720}),
    ("phone_9x16", {"width": 390, "height": 844}),
)

BRAVE_CANDIDATES = (
    r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
    r"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe",
    "/usr/bin/brave-browser",
    "/usr/bin/brave",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
)


def _force_utf8_stdio():
    """Windows consoles default to cp1252; force UTF-8 so emoji HTML never crashes print/json."""
    try:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        if hasattr(sys.stderr, "reconfigure"):
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def read_html(argv):
    if len(argv) >= 3 and argv[2] and argv[2] != "-":
        return pathlib.Path(argv[2]).read_text(encoding="utf-8", errors="replace")
    # Always decode stdin as UTF-8 (errors=replace) — never rely on the console code page.
    try:
        raw = sys.stdin.buffer.read()
    except Exception:
        return sys.stdin.read() if hasattr(sys.stdin, "read") else ""
    if isinstance(raw, bytes):
        return raw.decode("utf-8", errors="replace")
    return str(raw or "")


def launch_browser(p):
    for path in BRAVE_CANDIDATES:
        if path and os.path.isfile(path):
            try:
                return p.chromium.launch(executable_path=path, headless=True)
            except Exception:
                pass
    try:
        return p.chromium.launch(channel="chrome", headless=True)
    except Exception:
        return p.chromium.launch(headless=True)


def _kill_browser_tree(browser):
    """Best-effort Windows process-tree kill so a hung Brave never orphans pipes."""
    try:
        proc = getattr(browser, "process", None)
        if proc is None:
            return
        pid = getattr(proc, "pid", None)
        if not pid:
            return
        if os.name == "nt":
            import subprocess
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        else:
            try:
                os.kill(pid, 9)
            except Exception:
                pass
    except Exception:
        pass


def close_browser_safe(browser, context=None):
    try:
        if context is not None:
            context.close()
    except Exception:
        pass
    try:
        if browser is not None:
            browser.close()
    except Exception:
        _kill_browser_tree(browser)
    else:
        # Even after a clean close, sweep orphans on Windows if the handle stuck.
        pass


def block_network(context):
    def _route(route):
        url = route.request.url
        if url.startswith("file:") or url.startswith("data:") or url.startswith("blob:"):
            route.continue_()
        else:
            route.abort()

    context.route("**/*", _route)


def lum(rgb):
    # relative luminance (sRGB), rough WCAG-style
    def f(c):
        c = c / 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = rgb
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def contrast_ratio(a, b):
    L1, L2 = lum(a), lum(b)
    hi, lo = (L1, L2) if L1 >= L2 else (L2, L1)
    return (hi + 0.05) / (lo + 0.05)


def parse_rgb(s):
    s = (s or "").strip()
    if s.startswith("rgb"):
        inner = s[s.find("(") + 1 : s.find(")")]
        parts = [p.strip() for p in inner.split(",")]
        if len(parts) >= 3:
            return (int(float(parts[0])), int(float(parts[1])), int(float(parts[2])))
    return None


def check_overflow(page, label, errors, viewports):
    t0 = time.time()
    metrics = page.evaluate(
        """() => {
      const de = document.documentElement;
      const body = document.body;
      const sw = Math.max(de.scrollWidth, body ? body.scrollWidth : 0);
      const iw = window.innerWidth;
      const sh = Math.max(de.scrollHeight, body ? body.scrollHeight : 0);
      const ih = window.innerHeight;
      const root = de.getBoundingClientRect();
      return {
        scrollWidth: sw, innerWidth: iw,
        scrollHeight: sh, innerHeight: ih,
        rootWidth: root.width, rootHeight: root.height
      };
    }"""
    )
    metrics["ms"] = int((time.time() - t0) * 1000)
    viewports[label] = metrics
    # Aliases expected by evelyn_4test_bench.js
    if label == "desk_16x9":
        viewports["16:9"] = dict(metrics)
    elif label == "phone_9x16":
        viewports["9:16"] = dict(metrics)
    if metrics["scrollWidth"] > metrics["innerWidth"] + 1:
        errors.append(
            "%s: horizontal overflow (scrollWidth %s > innerWidth %s)"
            % (label, metrics["scrollWidth"], metrics["innerWidth"])
        )
    if metrics["rootWidth"] <= 0 or metrics["rootHeight"] <= 0:
        errors.append("%s: root layout bounds are empty" % label)


def _reset_category_filter(page):
    """Click All / clear category filter so search/modal checks are not skewed."""
    try:
        page.evaluate(
            """() => {
              const nodes = Array.from(document.querySelectorAll(
                'button[data-category], button[data-cat], button[data-filter], [role="tab"], .chip, .chips button, .filter-btn, .filter button, .filters button'
              ));
              for (const el of nodes) {
                const v = (
                  el.getAttribute('data-category') ||
                  el.getAttribute('data-cat') ||
                  el.getAttribute('data-filter') ||
                  (el.textContent || '')
                ).trim().toLowerCase();
                if (v === 'all' || v === 'everything' || v === 'any' || v === '*') {
                  el.click();
                  return true;
                }
              }
              return false;
            }"""
        )
        page.wait_for_timeout(80)
    except Exception:
        pass


def _resolve_bg_fg(page):
    """Return body fg + first non-transparent ancestor background (body/html/#app/main)."""
    return page.evaluate(
        """() => {
          function solidBg(el) {
            if (!el) return null;
            const st = getComputedStyle(el);
            const bg = st.backgroundColor || '';
            if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return null;
            return bg;
          }
          const body = document.body;
          const fg = body ? getComputedStyle(body).color : 'rgb(0,0,0)';
          let bg = solidBg(body);
          const chain = [document.documentElement, document.getElementById('app'), document.querySelector('main'), document.querySelector('.app')];
          for (const el of chain) {
            if (bg) break;
            bg = solidBg(el);
          }
          if (!bg) bg = 'rgb(255,255,255)';
          return { bg: bg, fg: fg };
        }"""
    )


def _disable_transitions(page):
    try:
        page.add_style_tag(
            content="*,*::before,*::after{transition:none!important;animation:none!important;}"
        )
    except Exception:
        pass


def _card_visible_js():
    return """() => Array.from(document.querySelectorAll('[data-card], .card, .product-card, article.card, .catalog-card, .product'))
              .filter(el => {
                const st = getComputedStyle(el);
                return st.display !== 'none' && st.visibility !== 'hidden' && el.offsetParent !== null;
              }).length"""


def _modal_visible_js():
    """True when a dialog/modal is open AND ancestors are not opacity:0 / visibility:hidden."""
    return """() => {
      function ancestorsOk(el) {
        let n = el;
        while (n && n.nodeType === 1) {
          const st = getComputedStyle(n);
          if (st.display === 'none' || st.visibility === 'hidden') return false;
          if (parseFloat(st.opacity || '1') < 0.05) return false;
          n = n.parentElement;
        }
        return true;
      }
      const sels = ['[role="dialog"]', 'dialog', '.modal', '#modal', '[data-modal]', '.dialog', '.modal-overlay', '.modal-backdrop'];
      for (const s of sels) {
        const el = document.querySelector(s);
        if (!el) continue;
        if (el.tagName === 'DIALOG' && !el.open) continue;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        if (parseFloat(st.opacity || '1') < 0.05) continue;
        if (!ancestorsOk(el)) continue;
        if (el.tagName === 'DIALOG' && el.open) return true;
        if (el.classList.contains('open') || el.classList.contains('active') ||
            el.getAttribute('aria-hidden') === 'false' || el.getAttribute('aria-hidden') !== 'true') {
          const r = el.getBoundingClientRect();
          if (r.width > 40 && r.height > 40) return true;
        }
      }
      return false;
    }"""


def check_landing(page, errors):
    cards = page.locator("[data-card], .card, .product-card, article.card")
    n = cards.count()
    if n < 6:
        # Do NOT count bare [data-category] (filter chips). Catalog-like only.
        n2 = page.locator(".catalog-card, .product, [data-card]").count()
        n = max(n, n2)
    if n < 6:
        errors.append("web_landing: expected at least 6 catalog cards, found %s" % n)

    cats = page.evaluate(
        """() => {
      const nodes = Array.from(document.querySelectorAll(
        'button[data-category], button[data-cat], button[data-filter], [role="tab"][data-category], .chip, .chips button, .filter-btn, .category, [data-filter]'
      ));
      const set = new Set();
      nodes.forEach(el => {
        const v = el.getAttribute('data-category') || el.getAttribute('data-cat') ||
                  el.getAttribute('data-filter') || el.textContent.trim();
        if (v) set.add(String(v).toLowerCase());
      });
      return Array.from(set);
    }"""
    )
    # Prefer explicit category controls; fall back to unique data-category on cards
    if len(cats) < 3:
        card_cats = page.evaluate(
            """() => {
              const set = new Set();
              document.querySelectorAll('[data-card][data-category], .card[data-category], .product[data-category], .catalog-card[data-category]').forEach(el => {
                const v = el.getAttribute('data-category');
                if (v) set.add(String(v).toLowerCase());
              });
              return Array.from(set);
            }"""
        )
        if len(card_cats) < 3:
            errors.append(
                "web_landing: expected 3 product categories, found %s"
                % max(len(cats), len(card_cats))
            )

    # Filter: click a non-"all" category control if present
    filter_btns = page.locator(
        "button[data-category], button[data-cat], button[data-filter], [role='tab'][data-category], "
        ".filter button, .filters button, nav.filters button, .chips button, .chip, .filter-btn"
    )
    if filter_btns.count() >= 1:
        before = page.evaluate(_card_visible_js())
        # click the last filter (often a specific category)
        idx = min(filter_btns.count() - 1, 2)
        try:
            filter_btns.nth(idx).click(timeout=3000)
            page.wait_for_timeout(100)
            after = page.evaluate(_card_visible_js())
            if after == before and filter_btns.count() > 1:
                # try first non-all-looking button
                for i in range(filter_btns.count()):
                    txt = (filter_btns.nth(i).inner_text() or "").strip().lower()
                    if txt in ("all", "everything", "any", ""):
                        continue
                    filter_btns.nth(i).click(timeout=3000)
                    page.wait_for_timeout(100)
                    after = page.evaluate(_card_visible_js())
                    break
            if after >= before and after == n:
                errors.append("web_landing: category filter did not hide any cards")
        except Exception as e:
            errors.append("web_landing: category filter click failed: %s" % str(e)[:120])

    # Reset category to All before search / modal so a leftover filter does not skew checks
    _reset_category_filter(page)

    # Search
    search = page.locator('input[type="search"], input[name*="search" i], #search, .search input, input[placeholder*="search" i]')
    if search.count() < 1:
        errors.append("web_landing: no search input found")
    else:
        try:
            search.first.fill("___no_match_xyz___")
            page.wait_for_timeout(100)
            visible = page.evaluate(_card_visible_js())
            if visible > 0 and visible >= 6:
                errors.append("web_landing: search filter did not hide cards for a nonsense query")
            search.first.fill("")
            page.wait_for_timeout(50)
        except Exception as e:
            errors.append("web_landing: search failed: %s" % str(e)[:120])

    _reset_category_filter(page)

    # Modal open / close
    opener = page.locator(
        "[data-card], .card, .product-card, .product, button[data-open], [data-modal-open]"
    )
    if opener.count() < 1:
        errors.append("web_landing: no card/control to open a detail modal")
        return
    try:
        opener.first.click(timeout=3000)
        page.wait_for_timeout(120)
        modal_visible = page.evaluate(_modal_visible_js())
        if not modal_visible:
            errors.append("web_landing: detail modal did not open after card click")
            return
        page.keyboard.press("Escape")
        page.wait_for_timeout(120)
        still = page.evaluate(_modal_visible_js())
        if still:
            # try close button then re-check
            closer = page.locator(
                '[aria-label*="close" i], .modal-close, .close-modal, #closeModal, #closeDetail, '
                '.close, button.close, [data-close], dialog .close, button:has-text("Close")'
            )
            if closer.count():
                closer.first.click(timeout=2000)
                page.wait_for_timeout(100)
                still = page.evaluate(_modal_visible_js())
            if still:
                errors.append("web_landing: modal did not close on Escape or close control")
        else:
            # reopen and close via button
            opener.first.click(timeout=3000)
            page.wait_for_timeout(80)
            closer = page.locator(
                '[aria-label*="close" i], .modal-close, .close-modal, #closeModal, #closeDetail, '
                '.close, button.close, [data-close], dialog button, button:has-text("Close")'
            )
            if closer.count() < 1:
                errors.append("web_landing: modal has no close button")
            else:
                closer.first.click(timeout=2000)
                page.wait_for_timeout(80)
    except Exception as e:
        errors.append("web_landing: modal interaction failed: %s" % str(e)[:140])


# ---------------------------------------------------------------------------
# Complexity ladder checkers (web_rung0_hello .. web_rung5_full_animated_site)
# Partial credit: append check ids to `passed_checks` / keep failures in `errors`.
# ---------------------------------------------------------------------------

def _pass(passed_checks, name):
    if name not in passed_checks:
        passed_checks.append(name)


def _fail(errors, msg):
    errors.append(msg)


def check_rung0_hello(page, errors, passed_checks):
    title = page.evaluate("() => (document.title || '').trim()")
    if title:
        _pass(passed_checks, "has_title")
    else:
        _fail(errors, "web_rung0_hello: missing <title>")
    h1 = page.locator("h1")
    if h1.count() < 1:
        _fail(errors, "web_rung0_hello: missing <h1>")
        return
    text = (h1.first.inner_text() or "").strip()
    if re.search(r"hello\s*world", text, re.I):
        _pass(passed_checks, "h1_hello_world")
    else:
        _fail(errors, "web_rung0_hello: h1 must contain 'Hello World' (got %r)" % text[:80])
    visible = page.evaluate(
        """() => {
          const h = document.querySelector('h1');
          if (!h) return false;
          const st = getComputedStyle(h);
          return st.display !== 'none' && st.visibility !== 'hidden' && h.offsetParent !== null;
        }"""
    )
    if visible:
        _pass(passed_checks, "h1_visible")
    else:
        _fail(errors, "web_rung0_hello: h1 is not visible")


def check_rung1_styled(page, errors, passed_checks):
    has_header = page.locator("header, [role='banner'], .header").count() > 0
    has_main = page.locator("main, #main, [role='main']").count() > 0
    has_footer = page.locator("footer, [role='contentinfo'], .footer").count() > 0
    if has_header:
        _pass(passed_checks, "has_header")
    else:
        _fail(errors, "web_rung1_styled: missing header")
    if has_main:
        _pass(passed_checks, "has_main")
    else:
        _fail(errors, "web_rung1_styled: missing main")
    if has_footer:
        _pass(passed_checks, "has_footer")
    else:
        _fail(errors, "web_rung1_styled: missing footer")

    css_vars = page.evaluate(
        """() => {
          const st = getComputedStyle(document.documentElement);
          const keys = ['--bg', '--fg', '--accent', '--bg-body', '--fg-text', '--color-bg', '--color-fg'];
          return keys.some(k => (st.getPropertyValue(k) || '').trim().length > 0);
        }"""
    )
    if css_vars:
        _pass(passed_checks, "css_variables")
    else:
        _fail(errors, "web_rung1_styled: expected CSS variables on :root (e.g. --bg/--fg)")

    colors = _resolve_bg_fg(page)
    bg = parse_rgb(colors["bg"])
    fg = parse_rgb(colors["fg"])
    if bg and fg:
        ratio = contrast_ratio(bg, fg)
        if ratio >= 4.5:
            _pass(passed_checks, "contrast_4_5")
        else:
            _fail(errors, "web_rung1_styled: body contrast %.2f < 4.5" % ratio)
    else:
        _fail(errors, "web_rung1_styled: could not read body colors")

    cards = page.locator(".card, [data-card], .feature-card, .tile, .panel")
    n = cards.count()
    if n >= 3:
        _pass(passed_checks, "three_cards")
    else:
        _fail(errors, "web_rung1_styled: expected at least 3 cards, found %s" % n)


def check_rung2_interactive(page, errors, passed_checks):
    # Counter or toggle button that changes visible state
    btn = page.locator(
        "button#count, button#counter, button#inc, button#toggle, "
        "[data-action='inc'], [data-action='toggle'], [data-counter], "
        "button:has-text('+'), button:has-text('Increment'), button:has-text('Count'), "
        "button:has-text('Toggle'), #btn, .counter button, #app button"
    )
    out = page.locator("#count, #counter, #value, [data-count], #output, #status, output")
    if btn.count() < 1:
        _fail(errors, "web_rung2_interactive: no counter/toggle button found")
    else:
        before = ""
        if out.count():
            before = (out.first.inner_text() or "").strip()
        else:
            before = page.evaluate("() => (document.body && document.body.innerText || '').slice(0, 400)")
        try:
            btn.first.click(timeout=3000)
            page.wait_for_timeout(80)
            after = ""
            if out.count():
                after = (out.first.inner_text() or "").strip()
            else:
                after = page.evaluate("() => (document.body && document.body.innerText || '').slice(0, 400)")
            if after != before:
                _pass(passed_checks, "button_updates_dom")
            else:
                _fail(errors, "web_rung2_interactive: button click did not change visible state")
        except Exception as e:
            _fail(errors, "web_rung2_interactive: button click failed: %s" % str(e)[:120])

    inp = page.locator(
        "input[type='text'], input:not([type]), input[type='search'], #name, #text, #input"
    )
    mirror = page.locator("#preview, #mirror, #echo, [data-preview], #output, #status")
    if inp.count() < 1:
        _fail(errors, "web_rung2_interactive: no text input found")
    else:
        probe = "evelyn_ladder_probe_%s" % os.getpid()
        try:
            inp.first.fill(probe)
            page.wait_for_timeout(80)
            # Prefer dedicated mirror; else body text
            shown = False
            if mirror.count():
                shown = probe in ((mirror.first.inner_text() or "") + (mirror.first.get_attribute("value") or ""))
            if not shown:
                shown = page.evaluate(
                    """(p) => {
                      const body = document.body && document.body.innerText || '';
                      if (body.indexOf(p) >= 0) return true;
                      const els = document.querySelectorAll('#preview, #mirror, #echo, [data-preview], #output, #status, output');
                      for (const el of els) {
                        if ((el.textContent || '').indexOf(p) >= 0) return true;
                        if ((el.value || '').indexOf(p) >= 0) return true;
                      }
                      return false;
                    }""",
                    probe,
                )
            if shown:
                _pass(passed_checks, "input_updates_dom")
            else:
                _fail(errors, "web_rung2_interactive: typing into input did not update the page")
        except Exception as e:
            _fail(errors, "web_rung2_interactive: input failed: %s" % str(e)[:120])

    # Ban inline onclick that calls bare functions (IIFE-private) — static heuristic via page HTML
    bad_onclick = page.evaluate(
        """() => {
          const nodes = Array.from(document.querySelectorAll('[onclick]'));
          return nodes.map(n => n.getAttribute('onclick') || '').filter(s =>
            /^(?:inc|toggle|count|openModal|closeModal|add|del|render)\\s*\\(/i.test(s.trim())
          );
        }"""
    )
    if bad_onclick:
        _fail(
            errors,
            "web_rung2_interactive: inline onclick=%r risks IIFE-private ReferenceError; use addEventListener"
            % (bad_onclick[0][:60],),
        )
    else:
        _pass(passed_checks, "no_iife_onclick")


def check_rung3_components(page, errors, passed_checks):
    cards = page.locator("[data-card], .card, .product-card, .feature-card, .catalog-card, article.card")
    n = cards.count()
    if n >= 4:
        _pass(passed_checks, "four_cards")
    else:
        _fail(errors, "web_rung3_components: expected at least 4 cards, found %s" % n)

    # Category filter
    filter_btns = page.locator(
        "button[data-category], button[data-cat], button[data-filter], "
        ".filter button, .filters button, .chips button, .chip, .filter-btn"
    )
    if filter_btns.count() < 1:
        _fail(errors, "web_rung3_components: no category filter controls")
    else:
        before = page.evaluate(_card_visible_js())
        try:
            for i in range(filter_btns.count()):
                txt = (filter_btns.nth(i).inner_text() or "").strip().lower()
                if txt in ("all", "everything", "any", ""):
                    continue
                filter_btns.nth(i).click(timeout=3000)
                page.wait_for_timeout(100)
                after = page.evaluate(_card_visible_js())
                if after < before:
                    _pass(passed_checks, "category_filter")
                    break
            else:
                _fail(errors, "web_rung3_components: category filter did not hide cards")
        except Exception as e:
            _fail(errors, "web_rung3_components: category filter failed: %s" % str(e)[:120])
    _reset_category_filter(page)

    # Search
    search = page.locator(
        'input[type="search"], input[name*="search" i], #search, .search input, input[placeholder*="search" i]'
    )
    if search.count() < 1:
        _fail(errors, "web_rung3_components: no search input")
    else:
        try:
            search.first.fill("___no_match_xyz___")
            page.wait_for_timeout(100)
            visible = page.evaluate(_card_visible_js())
            if visible == 0 or visible < max(1, n - 1):
                _pass(passed_checks, "search_filter")
            else:
                _fail(errors, "web_rung3_components: search did not hide cards")
            search.first.fill("")
            page.wait_for_timeout(50)
        except Exception as e:
            _fail(errors, "web_rung3_components: search failed: %s" % str(e)[:120])
    _reset_category_filter(page)

    # Theme
    theme = page.locator(
        'button[data-theme], #themeToggle, .theme-toggle, button:has-text("Dark"), '
        'button:has-text("Light"), [aria-label*="theme" i]'
    )
    if theme.count() < 1:
        _fail(errors, "web_rung3_components: no theme toggle")
    else:
        try:
            _disable_transitions(page)
            before_theme = page.evaluate(
                """() => document.documentElement.getAttribute('data-theme') ||
                         (document.body && document.body.getAttribute('data-theme')) ||
                         document.documentElement.className"""
            )
            before_colors = _resolve_bg_fg(page)
            theme.first.click(timeout=3000)
            page.wait_for_timeout(300)
            after_theme = page.evaluate(
                """() => document.documentElement.getAttribute('data-theme') ||
                         (document.body && document.body.getAttribute('data-theme')) ||
                         document.documentElement.className"""
            )
            after_colors = _resolve_bg_fg(page)
            if before_theme != after_theme or before_colors["bg"] != after_colors["bg"]:
                _pass(passed_checks, "theme_toggle")
            else:
                _fail(errors, "web_rung3_components: theme toggle did not change theme")
        except Exception as e:
            _fail(errors, "web_rung3_components: theme toggle failed: %s" % str(e)[:120])

    # Modal open + Escape close
    opener = page.locator("[data-card], .card, .product-card, .feature-card, button[data-open], [data-modal-open]")
    if opener.count() < 1:
        _fail(errors, "web_rung3_components: no card to open modal")
        return
    try:
        opener.first.click(timeout=3000)
        page.wait_for_timeout(120)
        if page.evaluate(_modal_visible_js()):
            _pass(passed_checks, "modal_open")
        else:
            _fail(errors, "web_rung3_components: modal did not open")
            return
        page.keyboard.press("Escape")
        page.wait_for_timeout(120)
        if not page.evaluate(_modal_visible_js()):
            _pass(passed_checks, "modal_escape")
        else:
            closer = page.locator(
                '[aria-label*="close" i], .modal-close, .close-modal, button.close, [data-close], button:has-text("Close")'
            )
            if closer.count():
                closer.first.click(timeout=2000)
                page.wait_for_timeout(80)
            if not page.evaluate(_modal_visible_js()):
                _pass(passed_checks, "modal_escape")
            else:
                _fail(errors, "web_rung3_components: modal did not close on Escape/close")
    except Exception as e:
        _fail(errors, "web_rung3_components: modal interaction failed: %s" % str(e)[:140])


def _canvas_snapshot(page):
    return page.evaluate(
        """() => {
          const c = document.querySelector('canvas');
          if (c) {
            try {
              const ctx = c.getContext('2d');
              if (!ctx) return { kind: 'canvas', hash: 'no2d', w: c.width, h: c.height };
              const d = ctx.getImageData(0, 0, Math.min(c.width, 64), Math.min(c.height, 64)).data;
              let h = 2166136261 >>> 0;
              for (let i = 0; i < d.length; i += 17) { h ^= d[i]; h = Math.imul(h, 16777619); }
              return { kind: 'canvas', hash: (h >>> 0).toString(16), w: c.width, h: c.height };
            } catch (e) {
              return { kind: 'canvas', hash: 'err', msg: String(e && e.message || e).slice(0, 80) };
            }
          }
          const svg = document.querySelector('svg[data-anim], svg.anim, #anim svg, .hero-anim svg, svg');
          if (svg) {
            const t = svg.innerHTML.length + '|' + (svg.getAttribute('viewBox') || '') + '|' +
              Array.from(svg.querySelectorAll('[transform], circle, rect, path')).slice(0, 8)
                .map(el => (el.getAttribute('transform') || '') + (el.getAttribute('cx') || '') +
                           (el.getAttribute('cy') || '') + (el.getAttribute('x') || '')).join(';');
            let h = 2166136261 >>> 0;
            for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
            return { kind: 'svg', hash: (h >>> 0).toString(16) };
          }
          return { kind: 'none', hash: '0' };
        }"""
    )


def check_rung4_canvas_anim(page, errors, passed_checks):
    has_surface = page.locator("canvas, svg[data-anim], svg.anim, #anim, .hero-anim").count() > 0
    if not has_surface and page.locator("canvas, svg").count() > 0:
        has_surface = True
    if has_surface:
        _pass(passed_checks, "has_anim_surface")
    else:
        _fail(errors, "web_rung4_canvas_anim: missing canvas or SVG animation surface")
        return

    play = page.locator(
        "button#play, button#pause, button#playPause, [data-action='play'], [data-action='pause'], "
        "button:has-text('Play'), button:has-text('Pause'), button:has-text('Toggle')"
    )
    speed = page.locator(
        "input[type='range'], #speed, [data-speed], input[name*='speed' i]"
    )
    if play.count() < 1:
        _fail(errors, "web_rung4_canvas_anim: missing Play/Pause control")
    else:
        _pass(passed_checks, "has_play_pause")
    if speed.count() < 1:
        _fail(errors, "web_rung4_canvas_anim: missing speed slider")
    else:
        _pass(passed_checks, "has_speed")

    # Ensure playing
    try:
        # Click Play if labeled Pause is not already active
        labels = []
        for i in range(min(play.count(), 4)):
            labels.append((play.nth(i).inner_text() or "").strip().lower())
        for i, lab in enumerate(labels):
            if "play" in lab and "pause" not in lab:
                play.nth(i).click(timeout=2000)
                page.wait_for_timeout(50)
                break
        a = _canvas_snapshot(page)
        page.wait_for_timeout(450)
        b = _canvas_snapshot(page)
        if a.get("hash") and b.get("hash") and a["hash"] != b["hash"]:
            _pass(passed_checks, "anim_moves_while_playing")
        else:
            _fail(errors, "web_rung4_canvas_anim: animation did not change while playing")

        # Pause
        paused = False
        for i in range(min(play.count(), 4)):
            lab = (play.nth(i).inner_text() or "").strip().lower()
            if "pause" in lab or "stop" in lab:
                play.nth(i).click(timeout=2000)
                paused = True
                break
        if not paused and play.count():
            play.first.click(timeout=2000)
        page.wait_for_timeout(80)
        c = _canvas_snapshot(page)
        page.wait_for_timeout(450)
        d = _canvas_snapshot(page)
        if c.get("hash") and d.get("hash") and c["hash"] == d["hash"]:
            _pass(passed_checks, "anim_still_while_paused")
        else:
            _fail(errors, "web_rung4_canvas_anim: animation still moved while paused")
    except Exception as e:
        _fail(errors, "web_rung4_canvas_anim: motion check failed: %s" % str(e)[:140])


def check_rung5_full_animated_site(page, errors, passed_checks):
    # Collapsing nav at phone width is checked after overflow loop; here do desk interactions.
    nav = page.locator("nav, header nav, #nav, .nav-links, .links")
    toggle = page.locator(
        "button.menu, button.hamburger, #menuToggle, [aria-expanded], "
        "button:has-text('Menu'), .nav-toggle, [data-nav-toggle]"
    )
    if nav.count() < 1:
        _fail(errors, "web_rung5_full_animated_site: missing nav")
    else:
        _pass(passed_checks, "has_nav")

    # Hero canvas/anim
    if page.locator("canvas, .hero canvas, #hero-anim, .hero-anim").count() >= 1:
        _pass(passed_checks, "hero_anim")
        # light motion smoke
        try:
            play = page.locator(
                "button#play, button#playPause, [data-action='play'], button:has-text('Play')"
            )
            if play.count():
                play.first.click(timeout=2000)
            a = _canvas_snapshot(page)
            page.wait_for_timeout(400)
            b = _canvas_snapshot(page)
            if a.get("hash") != b.get("hash"):
                _pass(passed_checks, "hero_anim_moves")
            else:
                _fail(errors, "web_rung5_full_animated_site: hero animation did not move")
        except Exception as e:
            _fail(errors, "web_rung5_full_animated_site: hero anim check failed: %s" % str(e)[:120])
    else:
        _fail(errors, "web_rung5_full_animated_site: missing hero canvas/animation")

    # Gallery / feature cards + filter
    cards = page.locator("[data-card], .card, .feature-card, .gallery-card, .catalog-card")
    if cards.count() >= 4:
        _pass(passed_checks, "gallery_cards")
    else:
        _fail(errors, "web_rung5_full_animated_site: expected >=4 gallery/feature cards")

    filter_btns = page.locator(
        "button[data-category], button[data-filter], .filter button, .chips button, .filter-btn"
    )
    if filter_btns.count() >= 1:
        _pass(passed_checks, "has_filters")
    else:
        _fail(errors, "web_rung5_full_animated_site: missing category filters")

    # Theme + localStorage
    theme = page.locator(
        'button[data-theme], #themeToggle, .theme-toggle, button:has-text("Dark"), '
        'button:has-text("Light"), [aria-label*="theme" i]'
    )
    if theme.count() < 1:
        _fail(errors, "web_rung5_full_animated_site: missing theme toggle")
    else:
        try:
            _disable_transitions(page)
            theme.first.click(timeout=3000)
            page.wait_for_timeout(200)
            stored = page.evaluate(
                """() => {
                  try {
                    for (let i = 0; i < localStorage.length; i++) {
                      const k = localStorage.key(i) || '';
                      const v = (localStorage.getItem(k) || '').toLowerCase();
                      if (/theme|dark|light/.test(k.toLowerCase()) || /dark|light/.test(v)) return true;
                    }
                    const t = document.documentElement.getAttribute('data-theme') ||
                              (document.body && document.body.getAttribute('data-theme')) || '';
                    return !!t;
                  } catch (e) { return false; }
                }"""
            )
            if stored:
                _pass(passed_checks, "theme_persisted")
            else:
                _fail(errors, "web_rung5_full_animated_site: theme not reflected in data-theme/localStorage")
        except Exception as e:
            _fail(errors, "web_rung5_full_animated_site: theme failed: %s" % str(e)[:120])

    # Modal
    opener = page.locator("[data-card], .card, .feature-card, .gallery-card, [data-modal-open]")
    if opener.count() < 1:
        _fail(errors, "web_rung5_full_animated_site: no modal opener")
    else:
        try:
            opener.first.click(timeout=3000)
            page.wait_for_timeout(120)
            if page.evaluate(_modal_visible_js()):
                _pass(passed_checks, "modal_open")
                page.keyboard.press("Escape")
                page.wait_for_timeout(100)
                if not page.evaluate(_modal_visible_js()):
                    _pass(passed_checks, "modal_escape")
                else:
                    _fail(errors, "web_rung5_full_animated_site: modal Escape close failed")
            else:
                _fail(errors, "web_rung5_full_animated_site: modal did not open")
        except Exception as e:
            _fail(errors, "web_rung5_full_animated_site: modal failed: %s" % str(e)[:120])

    # Narrow nav collapse (set phone viewport temporarily; caller also checks overflow)
    try:
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(100)
        if toggle.count() >= 1:
            _pass(passed_checks, "nav_toggle_present")
            # Expanded false or links hidden until toggle
            collapsed = page.evaluate(
                """() => {
                  const links = document.querySelectorAll('nav a, .nav-links a, .links a, header nav a');
                  let hidden = 0;
                  for (const a of links) {
                    const st = getComputedStyle(a);
                    if (st.display === 'none' || st.visibility === 'hidden' || a.offsetParent === null) hidden++;
                  }
                  const btn = document.querySelector('button.menu, button.hamburger, #menuToggle, [aria-expanded], .nav-toggle');
                  const exp = btn && btn.getAttribute('aria-expanded');
                  return { hidden, total: links.length, exp };
                }"""
            )
            if collapsed.get("total", 0) == 0 or collapsed.get("hidden", 0) > 0 or collapsed.get("exp") == "false":
                _pass(passed_checks, "nav_collapses_narrow")
            else:
                # Try clicking toggle then links appear
                toggle.first.click(timeout=2000)
                page.wait_for_timeout(80)
                after = page.evaluate(_card_visible_js())  # not ideal; check link visibility
                openish = page.evaluate(
                    """() => {
                      const btn = document.querySelector('[aria-expanded]');
                      if (btn && btn.getAttribute('aria-expanded') === 'true') return true;
                      const links = document.querySelectorAll('nav a, .nav-links a, .links a');
                      return Array.from(links).some(a => a.offsetParent !== null);
                    }"""
                )
                if openish:
                    _pass(passed_checks, "nav_collapses_narrow")
                else:
                    _fail(errors, "web_rung5_full_animated_site: nav does not collapse/toggle at 390px")
        else:
            _fail(errors, "web_rung5_full_animated_site: missing menu toggle for narrow nav")
        page.set_viewport_size({"width": 1280, "height": 720})
        page.wait_for_timeout(50)
    except Exception as e:
        _fail(errors, "web_rung5_full_animated_site: nav collapse check failed: %s" % str(e)[:120])


def check_dashboard(page, errors):
    # Add item — accept common ids; exclude pure search boxes when picking text inputs
    add_input = page.locator(
        'input[name*="task" i], input[name*="item" i], #taskInput, #task-input, #taskName, '
        '#newItem, #itemName, .add-form input[type="text"], .add-form input:not([type]), '
        'form input[type="text"]:not([type="search"]):not(#search):not([name*="search" i])'
    )
    add_btn = page.locator(
        'button[type="submit"], button#add, button.add, [data-add], button:has-text("Add")'
    )
    if add_input.count() < 1:
        errors.append("web_dashboard: no text input to add items")
        return
    label = "evelyn_probe_%s" % os.getpid()
    try:
        add_input.first.fill(label)
        if add_btn.count():
            add_btn.first.click(timeout=3000)
        else:
            add_input.first.press("Enter")
        page.wait_for_timeout(120)
    except Exception as e:
        errors.append("web_dashboard: add item failed: %s" % str(e)[:120])
        return

    has_item = page.evaluate(
        """(label) => {
          const t = document.body && document.body.innerText || '';
          return t.indexOf(label) >= 0;
        }""",
        label,
    )
    if not has_item:
        errors.append("web_dashboard: added item text not visible in the page")

    # SVG chart present / updates — require bars only when items exist
    svg_bars = page.locator("svg rect, svg .bar, svg [data-bar]")
    bars_before = svg_bars.count()
    if page.locator("svg").count() < 1:
        errors.append("web_dashboard: no SVG chart found")
    elif bars_before < 1:
        errors.append("web_dashboard: SVG has no bar rects after add")

    # Toggle
    toggle = page.locator(
        'input[type="checkbox"], button[data-toggle], [data-action="toggle"], .item button, li button, .task button'
    )
    try:
        if toggle.count():
            toggle.first.click(timeout=3000)
            page.wait_for_timeout(80)
    except Exception as e:
        errors.append("web_dashboard: toggle failed: %s" % str(e)[:100])

    # localStorage persistence
    stored = page.evaluate(
        """(label) => {
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              const v = localStorage.getItem(k) || '';
              if (v.indexOf(label) >= 0) return true;
            }
          } catch (e) {}
          return false;
        }""",
        label,
    )
    if not stored:
        errors.append("web_dashboard: item not found in localStorage after add")

    page.reload(wait_until="domcontentloaded")
    page.wait_for_timeout(150)
    after_reload = page.evaluate(
        """(label) => (document.body && document.body.innerText || '').indexOf(label) >= 0""",
        label,
    )
    if not after_reload:
        errors.append("web_dashboard: item did not persist across reload")

    # Delete — row-scoped only; never TreeWalker's first button under <main>
    try:
        clicked = page.evaluate(
            """(label) => {
              const rows = Array.from(document.querySelectorAll(
                'li, .item, .task, .row, tr, [data-item], .list-item, .todo'
              ));
              let row = rows.find(r => (r.textContent || '').indexOf(label) >= 0) || null;
              if (!row) {
                // Narrowest element that contains the label text (not body/main)
                const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                let n, best = null;
                while ((n = walker.nextNode())) {
                  if ((n.nodeValue || '').indexOf(label) < 0) continue;
                  let el = n.parentElement;
                  while (el && el !== document.body && el !== document.documentElement) {
                    if (/^(LI|TR|DIV|ARTICLE|SECTION)$/i.test(el.tagName) &&
                        !/^(MAIN|BODY|HTML|NAV|HEADER|FOOTER)$/i.test(el.tagName) &&
                        (el.textContent || '').indexOf(label) >= 0) {
                      best = el;
                      break;
                    }
                    el = el.parentElement;
                  }
                  if (best) break;
                }
                row = best;
              }
              if (!row) return false;
              const btn = row.querySelector(
                'button[data-delete], [data-action="delete"], .delete, .del, ' +
                'button[aria-label*="delete" i], button[aria-label*="remove" i]'
              ) || Array.from(row.querySelectorAll('button')).find(b => {
                const t = (b.textContent || '').trim();
                return /^(del|delete|remove|×|✕|x)$/i.test(t);
              });
              if (!btn) return false;
              btn.click();
              return true;
            }""",
            label,
        )
        if not clicked:
            # Fallback: global delete selectors that still prefer last (our probe)
            delete_btn = page.locator(
                'button[data-delete], [data-action="delete"], button:has-text("Delete"), '
                'button:has-text("Remove"), button:has-text("Del"), .delete, .del'
            )
            if delete_btn.count():
                delete_btn.last.click(timeout=3000)
            else:
                errors.append("web_dashboard: no row-scoped delete control for the probe item")
        page.wait_for_timeout(100)
        gone = page.evaluate(
            """(label) => (document.body && document.body.innerText || '').indexOf(label) < 0""",
            label,
        )
        if not gone:
            errors.append("web_dashboard: delete did not remove the item from the page")
    except Exception as e:
        errors.append("web_dashboard: delete failed: %s" % str(e)[:120])

    page.wait_for_timeout(50)
    # After deleting the sole probe item, 0 SVG bars is OK (empty chart).
    remaining_items = page.evaluate(
        """() => {
          const nodes = document.querySelectorAll('li, .item, .task, [data-item], .list-item, .todo');
          return Array.from(nodes).filter(el => {
            const t = (el.textContent || '').trim();
            return t.length > 0 && el.offsetParent !== null;
          }).length;
        }"""
    )
    bars_after = page.locator("svg rect, svg .bar, svg [data-bar]").count()
    if page.locator("svg").count() >= 1 and remaining_items > 0 and bars_after < 1:
        errors.append("web_dashboard: SVG bars missing after state changes")

    # Theme toggle — disable transitions / wait >=400ms; walk ancestors for bg
    theme = page.locator(
        'button[data-theme], #themeToggle, .theme-toggle, button:has-text("Dark"), button:has-text("Light"), [aria-label*="theme" i]'
    )
    if theme.count() < 1:
        errors.append("web_dashboard: no theme toggle found")
    else:
        try:
            _disable_transitions(page)
            before_meta = page.evaluate(
                """() => ({
                  cls: document.documentElement.className + ' ' + (document.body && document.body.className || ''),
                  theme: document.documentElement.getAttribute('data-theme') || (document.body && document.body.getAttribute('data-theme')) || ''
                })"""
            )
            before_colors = _resolve_bg_fg(page)
            theme.first.click(timeout=3000)
            page.wait_for_timeout(400)
            after_meta = page.evaluate(
                """() => ({
                  cls: document.documentElement.className + ' ' + (document.body && document.body.className || ''),
                  theme: document.documentElement.getAttribute('data-theme') || (document.body && document.body.getAttribute('data-theme')) || ''
                })"""
            )
            after_colors = _resolve_bg_fg(page)
            if (
                before_meta["cls"] == after_meta["cls"]
                and before_meta["theme"] == after_meta["theme"]
                and before_colors["bg"] == after_colors["bg"]
            ):
                errors.append("web_dashboard: theme toggle did not change page theme")
            bg = parse_rgb(after_colors["bg"])
            fg = parse_rgb(after_colors["fg"])
            if bg and fg:
                ratio = contrast_ratio(bg, fg)
                if ratio < 3.0:
                    errors.append(
                        "web_dashboard: body text contrast too low (ratio %.2f < 3)" % ratio
                    )
        except Exception as e:
            errors.append("web_dashboard: theme toggle failed: %s" % str(e)[:120])


LADDER_EXPECTED = {
    "web_rung0_hello": ["has_title", "h1_hello_world", "h1_visible"],
    "web_rung1_styled": ["has_header", "has_main", "has_footer", "css_variables", "contrast_4_5", "three_cards"],
    "web_rung2_interactive": ["button_updates_dom", "input_updates_dom", "no_iife_onclick"],
    "web_rung3_components": [
        "four_cards", "category_filter", "search_filter", "theme_toggle", "modal_open", "modal_escape"
    ],
    "web_rung4_canvas_anim": [
        "has_anim_surface", "has_play_pause", "has_speed", "anim_moves_while_playing", "anim_still_while_paused"
    ],
    "web_rung5_full_animated_site": [
        "has_nav", "hero_anim", "hero_anim_moves", "gallery_cards", "has_filters",
        "theme_persisted", "modal_open", "modal_escape", "nav_toggle_present", "nav_collapses_narrow"
    ],
}


def main():
    task = sys.argv[1] if len(sys.argv) > 1 else ""
    errors = []
    passed_checks = []
    viewports = {}
    html = read_html(sys.argv)
    if not html.strip():
        print(json.dumps({"ok": False, "errors": ["empty HTML"], "viewports": {}, "passed": 0, "total": 1, "evidence": []}))
        return 1

    # Strip a leading fence if a model left fences in
    stripped = html.strip()
    if stripped.startswith("```"):
        lines = stripped.split("\n")
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        html = "\n".join(lines)

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".html", prefix="evelyn_web_")
    try:
        tmp.write(html.encode("utf-8"))
        tmp.close()
        uri = pathlib.Path(tmp.name).as_uri()

        try:
            from playwright.sync_api import sync_playwright
        except Exception as e:
            print(json.dumps({"ok": False, "errors": ["playwright missing: %s" % e], "viewports": {}}))
            return 1

        with sync_playwright() as p:
            browser = None
            context = None
            try:
                browser = launch_browser(p)
                context = browser.new_context()
                block_network(context)
                # Inject a restrictive CSP meta via init script cannot block file loads easily;
                # network route abort covers http(s). Also deny window.fetch to remote.
                context.add_init_script(
                    """
                    (() => {
                      const blocked = [];
                      const origFetch = window.fetch;
                      window.fetch = function(input) {
                        const u = String(typeof input === 'string' ? input : (input && input.url) || '');
                        if (/^https?:/i.test(u)) {
                          blocked.push(u);
                          return Promise.reject(new Error('network blocked'));
                        }
                        return origFetch.apply(this, arguments);
                      };
                      window.__evelynBlocked = blocked;
                    })();
                    """
                )
                page = context.new_page()
                console_errors = []

                def on_console(msg):
                    if msg.type == "error":
                        console_errors.append("console.error: %s" % msg.text)

                def on_pageerror(err):
                    console_errors.append("pageerror: %s" % err)

                page.on("console", on_console)
                page.on("pageerror", on_pageerror)

                try:
                    page.goto(uri, wait_until="domcontentloaded", timeout=30000)
                except Exception as e:
                    errors.append("page failed to load: %s" % str(e)[:160])
                    print(json.dumps({"ok": False, "errors": errors[:12], "viewports": viewports}))
                    return 1

                page.wait_for_timeout(150)
                if console_errors:
                    errors.append(console_errors[0][:200])

                # Task-specific interactions at desk size first
                page.set_viewport_size(VIEWPORTS[0][1])
                page.wait_for_timeout(80)
                if task == "web_landing":
                    check_landing(page, errors)
                elif task == "web_dashboard":
                    check_dashboard(page, errors)
                elif task == "web_rung0_hello":
                    check_rung0_hello(page, errors, passed_checks)
                elif task == "web_rung1_styled":
                    check_rung1_styled(page, errors, passed_checks)
                elif task == "web_rung2_interactive":
                    check_rung2_interactive(page, errors, passed_checks)
                elif task == "web_rung3_components":
                    check_rung3_components(page, errors, passed_checks)
                elif task == "web_rung4_canvas_anim":
                    check_rung4_canvas_anim(page, errors, passed_checks)
                elif task == "web_rung5_full_animated_site":
                    check_rung5_full_animated_site(page, errors, passed_checks)
                else:
                    errors.append("unknown task %s" % task)

                # Overflow / layout at both viewports
                for label, size in VIEWPORTS:
                    page.set_viewport_size(size)
                    page.wait_for_timeout(80)
                    check_overflow(page, label, errors, viewports)
                if not any("horizontal overflow" in e for e in errors):
                    _pass(passed_checks, "no_horizontal_overflow")
            finally:
                close_browser_safe(browser, context)
                _kill_browser_tree(browser)
    finally:
        try:
            os.unlink(tmp.name)
        except Exception:
            pass

    expected = LADDER_EXPECTED.get(task)
    if expected is not None:
        # Ladder: total = expected checks + overflow check
        total = len(expected) + 1
        passed = len([c for c in passed_checks if c in expected or c == "no_horizontal_overflow"])
    else:
        # Held-out tasks: binary-ish partial credit from error count
        total = max(1, len(errors) + (0 if errors else 1))
        passed = 0 if errors else total
        if not errors:
            passed_checks.append("all_ok")

    evidence = errors[:3] if errors else list(passed_checks[:3])
    out = {
        "ok": len(errors) == 0,
        "errors": errors[:12],
        "viewports": viewports,
        "passed": passed,
        "total": total,
        "evidence": [str(e).replace("\n", " ")[:220] for e in evidence],
        "passedChecks": passed_checks,
    }
    print(json.dumps(out))
    return 0 if out["ok"] else 1


if __name__ == "__main__":
    _force_utf8_stdio()
    try:
        sys.exit(main() or 0)
    except Exception as e:
        # Never leak a raw traceback into the harness as "code errors".
        msg = "%s: %s" % (type(e).__name__, str(e)[:200])
        try:
            print(json.dumps({"ok": False, "errors": ["verifier crashed: " + msg], "viewports": {}}))
        except Exception:
            sys.stdout.write('{"ok":false,"errors":["verifier crashed"],"viewports":{}}\n')
        sys.exit(1)
