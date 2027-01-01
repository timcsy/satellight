"""Exercise an isolated server using Chrome. Requires Playwright and local maps."""

import tempfile, subprocess, sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def check(browser, origin):
    page = browser.new_page(viewport={"width": 1380, "height": 940})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    page.goto(origin)
    at = page.locator
    click = page.click
    expect(at("#health")).to_contain_text("模擬錄製中")
    page.wait_for_function("img && img.naturalWidth===640")
    page.select_option("#reference", "1")
    expect(at("#location")).to_contain_text("相對高度")
    assert page.evaluate("geo(22.9999,120.2189,14)[0]===geo(...info.maps[key])[0]")
    page.select_option("#reference", "0")
    for region, n in [("Tainan", 7), ("NCKU", 2)]:
        page.select_option("#region", region)
        zooms = at("#zoom option").all_text_contents()
        assert len(zooms) == n
        for z in zooms:
            page.select_option("#zoom", z.split()[1])
            page.wait_for_function("img.complete&&img.naturalWidth===640")
    box = at("#map").bounding_box()
    page.mouse.move(box["x"] + 50, box["y"] + 50)
    page.mouse.down()
    page.mouse.move(box["x"] + 150, box["y"] + 80)
    page.mouse.up()
    assert page.evaluate("!tracking&&dx!==0")
    click("#follow")
    click("#navscience")
    expect(at("#light")).to_contain_text("頂面")
    click("#navpower")
    click("#field button")
    expect(at("#custom")).to_contain_text("光感 R")
    page.wait_for_function(
        "document.querySelector('#custom b')?.textContent.includes(v.TopR)"
    )
    click("#navsettings")
    page.fill("#limit", "600")
    click("#save")
    page.wait_for_function("cfg.limit===600")
    click("#new")
    page.select_option("#speed", "8")
    for scene, flag in [
        ("nofix", "!v.fix"),
        ("saturation", "v.TopQuality===3"),
        ("gap", "r.stats.gap"),
        ("crc", "r.stats.crc"),
        ("duplicate", "r.stats.duplicate"),
        ("unknown", "r.stats.unknown"),
        ("version", "r.stats.version"),
        ("truncated", "r.stats.discarded_bytes"),
        ("stale", "stale('Tout')"),
        ("silent", "r.rx_age>4.5"),
        ("storage", "s.error&&s.paused"),
    ]:
        page.select_option("#scene", scene)
        page.wait_for_function("s.scene==='" + scene + "'&&(" + flag + ")")
    page.select_option("#scene", "normal")
    click("#step")
    page.wait_for_function("s.paused&&v.fix&&r.rx_age===0")
    before = page.evaluate("r.id")
    click("#step")
    page.wait_for_function("r.id===" + str(before + 1))
    click("#dry")
    page.set_input_files(
        "#batch",
        {"name": "test.txt", "mimeType": "text/plain", "buffer": b"NOP\nSAFE\n"},
    )
    click("#dryBatch")
    click("#navlink")
    expect(at("#events")).to_contain_text("SIM ONLY SAFE")
    click("#navarchive")
    click("#refresh")
    for link in at("#downloads a").all():
        with page.expect_download() as dl:
            link.click()
        assert dl.value.path().stat().st_size > 0
    click("#load")
    page.wait_for_function("r.id===1 && !!session")
    click("#play")
    page.wait_for_function("r.id>1")
    click("#live")
    page.wait_for_function("!session&&r.id>2")
    click("#navsettings")
    click("#pause")
    page.wait_for_function("!s.paused")
    click("#navflight")
    click("#play")
    cnt = page.evaluate("s.count")
    page.wait_for_function("s.count>" + str(cnt) + '&&session!==""')
    click("#live")
    page.set_viewport_size({"width": 390, "height": 844})
    for nav in ["flight", "settings", "link", "archive", "power", "science"]:
        click("#nav" + nav)
        assert page.evaluate("document.documentElement.scrollWidth<=390"), nav
    page.context.set_offline(True)
    expect(at("#notice")).to_contain_text("瀏覽器資料流中斷")
    page.context.set_offline(False)
    page.wait_for_function(
        "!document.querySelector('#notice').textContent.includes('瀏覽器')"
    )
    click("#navsettings")
    click("#stop")
    expect(at("#health")).to_contain_text("未錄製")
    assert not errors, errors
    print(
        "PASS • 9 maps, 6 pages, fault scenarios, fields, commands, exports, replay, mobile, offline"
    )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root, sync_playwright() as pw:
        proc = subprocess.Popen(
            [
                sys.executable,
                "-B",
                str(Path(__file__).with_name("server.py")),
                "--root",
                root,
                "--port",
                "0",
            ],
            stdout=subprocess.PIPE,
            text=True,
        )
        try:
            origin = proc.stdout.readline().strip()
            browser = pw.chromium.launch(channel="chrome")
            check(browser, origin)
            browser.close()
        finally:
            proc.terminate()
            proc.wait()
