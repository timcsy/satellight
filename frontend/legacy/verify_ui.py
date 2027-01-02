"""Exercise an isolated server using Chrome. Requires Playwright and local maps."""

import os
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(browser, origin):
    page = browser.new_page(viewport={"width": 1380, "height": 940})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(10000)
    page.route(
        "**/*",
        lambda route: (
            route.continue_()
            if route.request.url.startswith(origin + "/")
            else route.abort()
        ),
    )
    from telemetry import packet
    page.goto(origin)
    assert not page.locator('a[href="/lab.html"]').count()
    assert not page.request.get(origin + "/lab.html").ok

    page.goto(origin + "/lesson.html")
    page.fill("#line", "$Temp,27.5")
    page.click("#encode")
    expect(page.locator("#encoded")).to_be_hidden()
    for raw in (2750, -32768, 32767, 0):
        value = f"{raw / 100:.2f}"
        page.fill("#temp", value)
        page.fill("#line", "$Temp," + value)
        page.click("#encode")
        expect(page.locator("#encoded")).to_be_visible()
        expected = packet(35, struct.pack("<Bh", 18, raw), 42, 1000)
        for part in (expected[:19], expected[19:22], expected[22:]):
            assert part.hex(" ").upper() in page.inner_text("#bytes")
    page.fill("#tag", "$Team")
    page.select_option("#sep", "|")
    page.fill("#line", "$Team|0.00")
    page.click("#encode")
    expect(page.locator("#encoded")).to_be_visible()
    payload = bytes.fromhex(page.input_value("#quiz"))
    raw = struct.unpack("<Bh", payload)[1]
    page.fill("#answer", f"$Temp,{raw / 100:.2f}")
    page.click("#check")
    expect(page.locator("#result")).to_contain_text("正確")
    page.fill("#quiz", "12 FF FF")
    page.fill("#answer", "$Temp,-0.01")
    page.click("#check")
    expect(page.locator("#result")).to_contain_text("正確")
    page.click("#play")
    expect(page.locator("#stream")).to_contain_text("080001.00")
    page.select_option("#rate", "5")
    expect(page.locator("#stream")).to_contain_text("080004.00")
    expect(page.locator("#count")).to_contain_text("1 / 6")
    page.goto(origin)
    at = page.locator
    click = page.click
    expect(at("#health")).to_contain_text("模擬錄製中")
    page.wait_for_function("img && img.naturalWidth===640")
    page.select_option("#reference", "1")
    expect(at("#location")).to_contain_text("相對高度")
    expect(at("#location")).to_contain_text("方位角")
    assert page.evaluate("viewAngles(0,0,0,1,10,10)")==[90,45]
    assert page.evaluate("viewAngles(0,0,0,0,0,0)")==[None,None]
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
    click("#freeze")
    page.wait_for_function("frozen")
    click("#freeze")
    click("#navscience")
    expect(at("#light")).to_contain_text("頂面")
    click("#navpower")
    click("#field button")
    expect(at("#custom")).to_contain_text("光感 R")
    page.wait_for_function(
        "document.querySelector('#custom b')?.textContent.includes(v.TopR)"
    )
    click("#fieldList [data-edit]")
    page.fill('#field [name="label"]', "光感測試")
    click("#field button")
    expect(at("#custom")).to_contain_text("光感測試")
    click("#navlink")
    page.fill('#counter [name="kind"]', "32")
    page.fill('#counter [name="name"]', "定位計數")
    click("#counter button")
    expect(at("#counts")).to_contain_text("定位計數")
    click("#navsettings")
    page.locator("#calibration input").first.fill("0.01")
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
    page.select_option("#cmd", "28V_ON")
    click("#dry")
    expect(at("#cmdState")).to_contain_text("28V 開")
    page.select_option("#cmd", "PPS_START")
    click("#dry")
    expect(at("#cmdState")).to_contain_text("PPS 開")
    page.set_input_files(
        "#batch",
        {"name": "test.txt", "mimeType": "text/plain", "buffer": b"NOP\nSAFE\n"},
    )
    click("#dryBatch")
    click("#navlink")
    expect(at("#events")).to_contain_text("SIM ONLY SAFE")
    click("#clearLog")
    expect(at("#events")).not_to_contain_text("SIM ONLY SAFE")
    click("#restoreLog")
    expect(at("#events")).to_contain_text("SIM ONLY SAFE")
    click("#navarchive")
    click("#refresh")
    import json
    import zipfile

    page.select_option("#brTemp", "19")
    page.select_option("#brInterval", "2")
    with page.expect_download() as dl:
        click("#brDownload")
    with zipfile.ZipFile(dl.value.path()) as z:
        meta = json.loads(z.read("manifest.json"))
        assert (
            meta["temperature"] == "Tout"
            and meta["interval_s"] == 2
            and meta["simulated"]
        )
        assert b"$Temp," in z.read(meta["rx"])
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
    from telemetry import Simulator
    from test_parity import LEGACY

    # Linear E3, 16 samples, no residual bits. Confirm the dashboard uses the final reading.
    sim = Simulator()
    stream = sim.tick()
    e3 = struct.pack("<BBBBBHhh", 18, 16, 2, 0, 0, 0, 2600, 2605)
    pressure = bytes.fromhex("03 11 01 10 00 00 20") + struct.pack("<I", 101325)
    earlier = packet(228, pressure, 1, 100)
    stream += packet(227, e3, sim.seq, 0)
    stream += packet(228, pressure[:-4] + struct.pack("<I", 100000), sim.seq+1, 300)
    stream += packet(229, b"\x02" + earlier, sim.seq+2, 500)
    stream += packet(239, struct.pack("<BI", 1, 300), sim.seq+3, 600)
    for mode, blob in [("legacy", LEGACY), ("binary", stream)]:
        click("#navarchive")
        page.select_option("#source", mode)
        page.set_input_files(
            "#sourceFile",
            {
                "name": "input.raw",
                "mimeType": "application/octet-stream",
                "buffer": blob,
            },
        )
        click("#import")
        page.wait_for_function('data.session.endsWith("' + mode + '")&&v.fix===1')
        if mode == "legacy":
            expect(at("#outside")).to_contain_text("超出底圖")
            expect(at("#fix")).to_contain_text("12:35:19")
        else:
            page.evaluate("end=data.count;poll()")
            page.wait_for_function("v.TopR===14200 && v.Tin===26.75 && v.Pa===100000")
            click("#navarchive")
            click("#mergeHistory")
            expect(at("#historyNote")).to_contain_text("2 筆 · 非即時 1 筆")
            expect(at("#outlineNote")).to_contain_text("Burst 300 ms")
            expect(at("#outlineNote")).to_contain_text("0/20 秒，0 筆")
            assert page.evaluate("[...historyGroups.values()][0].map(p=>p[1])")==[101325,100000]
        click("#live")
        page.wait_for_function('!session&&data.session.endsWith("sim")')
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
        if "--fixture" in sys.argv:
            # Test georeferencing and local loading without redistributing workshop assets.
            path = Path(root) / "maps"
            path.mkdir()
            size = 640 * 640 * 3
            bmp = struct.pack(
                "<2sIHHIIiiHHIIiiII",
                b"BM",
                54 + size,
                0,
                0,
                54,
                40,
                640,
                640,
                1,
                24,
                0,
                size,
                0,
                0,
                0,
                0,
            ) + bytes(size)
            lines = []
            for region, a, b, zs in [
                ("Tainan", 23.1062, 120.2925, [7, 8, 9, 11, 13, 15, 16]),
                ("NCKU", 22.9999, 120.2189, [14, 16]),
            ]:
                for z in zs:
                    name = f"{region}_z{z}.bmp"
                    (path / name).write_bytes(bmp)
                    lines.append(f"{a},{b},640,640,{z},{name},")
            (path / "br_map.cfg").write_text("\n".join(lines))
            os.environ["SATELLIGHT_MAP"] = str(path)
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
