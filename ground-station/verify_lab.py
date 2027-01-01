"""Browser acceptance checks for the isolated classroom simulator."""

import json

from playwright.sync_api import expect


def check_lab(page, origin):
    page.goto(origin)
    assert page.locator('a[href="/lab.html"]').count()
    page.goto(origin + "/lab.html")
    at = page.locator
    click = page.click
    select = page.select_option
    fill = page.fill

    def send(button="#run"):
        with page.expect_response(origin + "/lab") as response:
            click(button)
        assert response.value.ok, response.value.text()
        expect(at("#status")).to_contain_text(
            "已套用" if button == "#review" else "完成"
        )
        click("#reveal")
        return response.value.json()

    send()
    expect(at("#received")).to_contain_text("Hello from SECEP!")
    select("#direction", "up")
    fill("#message", "PING")
    page.check("#ping")
    send()
    expect(at("#received")).to_contain_text("PONG")
    page.check("#practice")
    fill("#command", "PING")
    fill("#reply", "PONG")
    send()
    expect(at("#received")).to_contain_text("PONG")
    page.uncheck("#practice")
    fill("#listen", "3")
    send()
    expect(at("#received")).to_have_text("無紀錄")
    fill("#listen", "1")
    select("#task", "hello")
    assert page.input_value("#header") == "*"
    fill("#header", "SECEP")
    select("#scene", "loss")
    send()
    fill("#guess", "30")
    click("#grade")
    expect(at("#feedback")).to_have_text("正確")
    select("#task", "temp")
    select("#scene", "duplicate")
    send()
    expect(at("#values")).to_contain_text("NA")
    expect(at("#summary")).to_contain_text("缺號率 0%")
    select("#task", "monitor")
    select("#scene", "normal")
    fill("#header", "$Temp")
    fill("#tag", "$Temperature")
    page.check("#integer")
    fill("#raw", "250")
    old = send()
    expect(at("#summary")).to_contain_text("符合標頭或類型 0")
    fill("#header", "$Temperature")
    fill("#gain", "0.01")
    fill("#bias", "-1")
    fill("#raw", "700")
    d = send("#review")
    assert d["tx"] == old["tx"]
    expect(at("#values")).to_contain_text("1.5")
    fill("#prediction", "1.5")
    click("#compare")
    expect(at("#comparison")).to_have_text("正確")
    fill("#notes", "校正倍率")
    for button in ("#rawFile", "#report"):
        with page.expect_download() as item:
            click(button)
        data = item.value.path().read_bytes()
        if button == "#report":
            assert json.loads(data)["data"] == d
            assert json.loads(data)["notes"] == "校正倍率"
        else:
            assert data == b"".join(bytes.fromhex(r["hex"]) for r in d["rx"])
    fill("#gain", "1")
    fill("#bias", "0")
    select("#task", "adc")
    fill("#header", "$ADC")
    fill("#column", "3")
    send()
    expect(at("#values")).to_contain_text("7.9")
    select("#task", "gps")
    page.check("#practice")
    fill("#port1", "Serial")
    send()
    expect(at("#received")).to_have_text("無紀錄")
    fill("#port2", "RF_UART")
    fill("#header", "$GPGGA")
    send()
    expect(at("#location")).to_contain_text("10 筆定位")
    expect(at("#png")).to_be_enabled()
    select("#chart", index=1)
    expect(at("#png")).to_be_enabled()
    with page.expect_download() as item:
        click("#png")
    assert item.value.path().read_bytes().startswith(b"\x89PNG")
    page.uncheck("#practice")
    select("#tx", "bin")
    send()
    expect(at("#location")).to_contain_text("沒有有效定位")
    assert page.input_value("#rx") == "text"
    select("#rx", "bin")
    for task, kind, expected in [
        ("gps", 32, "有效定位"),
        ("temp", 35, "NA"),
        ("hello", 225, "Hello World"),
        ("adc", 64, "7.9"),
        ("monitor", 35, "7"),
        ("chat", 224, "PONG"),
    ]:
        select("#task", task)
        select("#kind", str(kind))
        send()
        expect(at("#values")).to_contain_text(expected)
    select("#task", "gps")
    select("#scene", "nofix")
    send()
    expect(at("#location")).to_contain_text("沒有有效定位")
    page.set_viewport_size({"width": 375, "height": 812})
    assert page.evaluate("document.body.scrollWidth<=innerWidth")
    page.set_viewport_size({"width": 1380, "height": 940})
    print(
        "PASS • classroom J1–K3, text/binary, independent endpoints, review, RX, JSON and map"
    )
