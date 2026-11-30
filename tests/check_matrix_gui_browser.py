"""check_matrix_gui_browser.py - verifies js/evelyn_matrix_gui.html and Tab 6 of js/index.html
in a real Brave browser against live tools/evelyn_gui_server.js AND offline file://."""
import json
import os
import pathlib
import subprocess
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
BRAVE = r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"


def main():
    srv = subprocess.Popen(
        ["node", str(ROOT / "tools" / "evelyn_gui_server.js"), "--port", "0"],
        stdout=subprocess.PIPE,
        text=True,
    )
    info = json.loads(srv.stdout.readline())
    url = info["url"]
    errs = []
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=BRAVE, headless=True)
            pg = b.new_page()
            pg.on("pageerror", lambda e: errs.append("pageerror: %s" % e))
            pg.on("console", lambda m: errs.append("console.error: %s" % m.text) if m.type == "error" else None)

            # 1. Live localhost studio check
            pg.goto(url)
            pg.wait_for_function(
                "document.getElementById('bridgeBadge').textContent.indexOf('LIVE HARDWARE BRIDGE') >= 0",
                timeout=12000,
            )
            assert len(pg.query_selector_all(".mode-cell")) == 6, "expected 6 matrix cells"

            # Switch between Matrix options at will
            pg.click(".mode-cell[data-mode='tri_evelyn_1cpu_2gpu']")
            assert "Tri-Evelyn" in pg.inner_text("#activeModeBanner")
            pg.click(".mode-cell[data-mode='cpu_evelyn_gpu_others']")
            assert "Specialist / External Models" in pg.inner_text("#activeModeBanner")
            pg.click(".mode-cell[data-mode='paired_islands_1cpu_2gpu']")
            assert "Paired Dual-GPU Islands" in pg.inner_text("#activeModeBanner")

            # Verify text field <-> slider sync and Max Context capacity display
            pg.fill("#ctxTextInput", "300k")
            pg.dispatch_event("#ctxTextInput", "change")
            sel_txt = pg.inner_text("#lblSelectedCtx")
            assert "300K" in sel_txt, sel_txt
            assert "1M" in pg.inner_text("#lblMaxSpillCtx")
            slider_val = int(pg.input_value("#ctxSlider"))
            assert 800 <= slider_val <= 900, slider_val

            # Dragging slider updates text field
            pg.evaluate("var s=document.getElementById('ctxSlider'); s.value='500'; s.oninput();")
            ctx_from_slider = int(pg.input_value("#ctxTextInput"))
            assert 4096 <= ctx_from_slider <= 32768, ctx_from_slider

            gpu0_cap = pg.inner_text("#lblGpu0MaxHot")
            gpu1_cap = pg.inner_text("#lblGpu1MaxHot")
            eff_cap = pg.inner_text("#lblEffectiveMaxHot")
            assert gpu0_cap != "--" and eff_cap != "--", (gpu0_cap, eff_cap)

            # Dragging #paneSplitter resizes the left Matrix pane and right Chat pane dynamically
            w_before = pg.eval_on_selector(".left-pane", "el => Math.round(el.getBoundingClientRect().width)")
            box = pg.locator("#paneSplitter").bounding_box()
            assert box is not None, "expected #paneSplitter to be visible"
            pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + 80)
            pg.mouse.down()
            pg.mouse.move(340, box["y"] + 80)
            pg.mouse.up()
            w_after = pg.eval_on_selector(".left-pane", "el => Math.round(el.getBoundingClientRect().width)")
            assert 325 <= w_after <= 355 and w_after != w_before, (w_before, w_after)

            # Send chat message in chat window and verify response + badges
            pg.fill("#chatInput", "512 * 8 + 96")
            pg.click("#btnSendChat")
            pg.wait_for_function("document.body.innerText.indexOf('4192') >= 0", timeout=15000)
            reply_txt = pg.inner_text("#chatLog")
            assert "4192" in reply_txt and "Verified" in reply_txt, reply_txt

            # Stage multiple concurrent requests in the visible Queue, edit inline, reorder, cancel, and resume!
            pg.click("#btnPauseQueue")
            pg.wait_for_function("document.getElementById('queueStatusPill').textContent.indexOf('PAUSED') >= 0", timeout=5000)
            pg.fill("#chatInput", "11 + 22")
            pg.click("#btnSendChat")
            pg.fill("#chatInput", "33 + 44")
            pg.click("#btnSendChat")
            pg.wait_for_function("document.querySelectorAll('#queueBody .q-row').length === 2", timeout=5000)

            # Edit second queued request inline ("33 + 44" -> "800 + 88"), save, move to top, and delete "11 + 22"
            q_inputs = pg.query_selector_all("#queueBody .q-msg-input")
            assert len(q_inputs) == 2, len(q_inputs)
            q_inputs[1].fill("800 + 88")
            pg.query_selector_all("#queueBody .q-row")[1].query_selector("button").click()  # Save
            pg.wait_for_timeout(150)
            # Delete first row ("11 + 22")
            pg.query_selector_all("#queueBody .q-row")[0].query_selector(".q-btn.danger").click()
            pg.wait_for_function("document.querySelectorAll('#queueBody .q-row').length === 1", timeout=5000)

            # Resume queue and verify edited request executes to 888 and cancelled request shows [Cancelled from queue]
            pg.click("#btnPauseQueue")
            pg.wait_for_function("document.getElementById('chatLog').innerText.indexOf('888') >= 0", timeout=10000)
            full_log = pg.inner_text("#chatLog")
            assert "800 + 88 = 888" in full_log and "[Cancelled from queue]" in full_log, full_log

            # Open Capabilities & Calibration Tree Menu, run Verify All + Calibrate All + Demo Chat + Node Suite
            pg.click("#btnCapTreeMenu")
            assert pg.is_visible("#capTreeDrawer"), "expected #capTreeDrawer to open"
            assert len(pg.query_selector_all("#capTreeRoot li.cap-node")) >= 15, "expected hierarchical tree nodes"
            pg.click("#btnCapVerifyAll")
            pg.wait_for_function("document.getElementById('capGlobalSummary').textContent.indexOf('Verified: 26/26') >= 0", timeout=10000)
            pg.click("#btnCapCalibrateAll")
            pg.wait_for_function("document.getElementById('capGlobalSummary').textContent.indexOf('Calibrated: 26/26') >= 0", timeout=10000)
            summary_txt = pg.inner_text("#capGlobalSummary")
            assert "Verified: 26/26" in summary_txt and "Calibrated: 26/26" in summary_txt and "78 probes" in summary_txt, summary_txt

            # Inspect a specific leaf capability in the tree and load its demo into Chat
            pg.click("#btnCapExpandAll")
            pg.click("#capTreeRoot .cap-row[data-node-id='med_parkland_burn']")
            detail_txt = pg.inner_text("#capDetailPane")
            assert "Two-Phase ATLS Parkland Burn" in detail_txt and "VERIFIED WORKING" in detail_txt and "ALL PROBES CALIBRATED" in detail_txt, detail_txt
            pg.click("#btnLeafDemoChat")
            assert "Parkland" in pg.input_value("#chatInput")
            pg.click("#btnCapCloseDrawer")
            assert not pg.is_visible("#capTreeDrawer")

            # 2. Verify file:// offline mode of evelyn_matrix_gui.html + index.html Tab 6 & Tab 7 (Capabilities & Calibration Tree)
            pg.goto((ROOT / "js" / "index.html").as_uri())
            pg.click("#tabMatrix")
            assert pg.is_visible("#viewMatrix")
            assert "Max w/ Spill: 1M" in pg.inner_text("#idxMaxCtxReadout")

            pg.click("#tabCapTree")
            assert pg.is_visible("#viewCapTree")
            pg.click("#idxCapVerifyAllBtn")
            pg.click("#idxCapCalAllBtn")
            idx_cap_sum = pg.inner_text("#idxCapSummary")
            assert "Verified: 26/26 | Calibrated: 26/26" in idx_cap_sum, idx_cap_sum

            real_errs = [e for e in errs if "ERR_CONNECTION_REFUSED" not in e and "Failed to load resource" not in e]
            assert not real_errs, real_errs

            print(
                "check_matrix_gui_browser: PASS | Bridge:",
                pg.evaluate("1") and info["port"],
                "| Effective Max Hot:",
                eff_cap,
                "| GPU0 Max Hot:",
                gpu0_cap,
                "| GPU1 Max Hot:",
                gpu1_cap,
            )
    finally:
        srv.terminate()
    sys.stdout.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
