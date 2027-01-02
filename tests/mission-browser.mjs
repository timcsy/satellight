import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const browser = await chromium.launch(
  process.env.CHROME ? { channel: "chrome" } : {},
);
try {
  const p = await browser.newPage({ offline: true }),
    errors = [];
  p.setDefaultTimeout(15000);
  p.on("pageerror", (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const open = (name) =>
    p.goto(pathToFileURL("dist/Satellight/" + name + ".html").href);
  const click = (id) => p.click("#" + id),
    fill = (id, v) => p.fill("#" + id, v),
    select = (id, v) => p.selectOption("#" + id, v),
    wait = (x) => p.waitForFunction(x),
    text = (id) => p.innerText("#" + id);
  const download = async (selector) => {
    const future = p.waitForEvent("download");
    await p.click(selector);
    return (await future).path();
  };
  await p.goto(pathToFileURL("dist/workshop.html").href);
  const tasks = JSON.parse(fs.readFileSync("teacher/workshop.json"));
  for (const [i, [, , ans]] of tasks.entries()) {
    await select("exercise", String(i));
    await fill("attempt", ans);
    await click("mark");
    assert.equal(await text("evaluation"), "正確");
  }
  console.log("Workshop", tasks.length, "lesson OK");
  await open("index");
  await wait("init && v.Tin===26.75 && v.fix");
  assert.equal(await p.locator("#summary .tile").count(), 3);
  assert.equal(await p.isVisible("#playback"), false);
  assert.equal(await p.isVisible("#att"), false);
  const panel = (label) =>
    p.getByRole("button", { name: label, exact: true }).click();
  const assertFits = async () => {
    const overflow = await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          "body,main,#workspace,.mapbox,#telemetry,#trend,#summary",
        ),
      ]
        .filter(
          (el) =>
            el.clientHeight &&
            (el.scrollHeight > el.clientHeight + 2 ||
              el.scrollWidth > el.clientWidth + 2),
        )
        .map((el) => el.id || el.className || el.tagName),
    );
    assert.deepEqual(overflow, []);
    assert(await p.isVisible("#map"));
  };
  for (const [width, height] of [
    [1366, 768],
    [1024, 640],
    [390, 844],
    [320, 640],
    [1280, 720],
  ]) {
    await p.setViewportSize({ width, height });
    await assertFits();
    if (width < 760) {
      await click("plotTab");
      await assertFits();
      await click("gpsTab");
    } else assert(await p.isVisible("#chart"));
    await click("textView");
    await wait('textMode && !$("textPanel").hidden');
    await assertFits();
    await click("binaryView");
    await wait("!textMode");
  }
  console.log("Flight viewport fits at five sizes, text and binary OK");
  await click("attTab");
  assert(await p.isVisible("#att"));
  await click("signalTab");
  await wait('document.getElementById("chart").width > 300');
  await click("gpsTab");
  await click("review");
  await wait('session && !playing && !$("playback").hidden');
  await click("live");
  await wait('!session && $("playback").hidden');
  await click("status");
  assert(await p.isVisible("#packetStats"));
  await click("navflight");
  if (process.env.SATELLIGHT_MAP) {
    assert.equal(await p.evaluate("Object.keys(info.maps).length"), 9);
    await wait("img?.night");
    // A second filter pass on the tint layer once made the entire tile white.
    assert(
      await p.evaluate(() => {
        const pixels = img.night
          .getContext("2d")
          .getImageData(0, 0, 300, 200).data;
        let low = 255,
          high = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          low = Math.min(low, pixels[i]);
          high = Math.max(high, pixels[i]);
        }
        return high - low > 50;
      }),
    );
    await click("palette");
    assert.equal(await p.getAttribute("#palette", "aria-pressed"), "true");
    await click("palette");
    for (const region of ["NCKU", "Tainan"]) {
      await select("region", region);
      for (const z of await p
        .locator("#zoom option")
        .evaluateAll((a) => a.map((x) => x.value))) {
        await select("zoom", z);
        await wait("img.complete && img.naturalWidth===640");
      }
    }
  }
  await wait(
    "document.getElementById('sat').style.transform.includes('rotate3d')",
  );
  for (const id of ["science", "power", "link", "archive", "settings"]) {
    await click("nav" + id);
    for (const tab of await p.locator("#" + id + " .switcher button").all()) {
      await tab.click();
      assert.equal(
        await p.locator("#" + id + " [data-panel]:visible").count(),
        1,
      );
      assert(await p.isVisible("#chart"));
      assert(await p.isVisible("#summary"));
    }
    await p
      .locator("#" + id + " .switcher button")
      .first()
      .click();
    assert(
      await p.evaluate(() => {
        const e = document.querySelector(
          "section:not([hidden]) [data-panel]:not([hidden])",
        );
        return (
          e.scrollHeight <= e.clientHeight + 2 &&
          e.scrollWidth <= e.clientWidth + 2
        );
      }),
      id,
    );
  }
  await click("navscience");
  assert.equal(await p.locator("#rgb i").count(), 15);
  await click("navpower");
  assert.equal(await p.locator("#rails svg").count(), 7);
  await panel("自訂監控");
  await p.click("#fields summary");
  await p.click("#field button");
  await wait('v["custom.0"]===14200');
  await fill('field [name="sensor"]', "2");
  await fill('field [name="offset"]', "4");
  await p.click("#field button");
  await wait('v["custom.1"]===14200');
  await click("navsettings");
  await click("pause");
  await wait("s.paused");
  for (const [scene, check] of Object.entries({
    gap: "r.stats.gap",
    duplicate: "r.stats.duplicate",
    version: "r.stats.version",
    crc: "r.stats.crc",
    truncated: "r.stats.truncated",
    unknown: "r.stats.unknown",
    saturation: "v.TopQuality===3",
    nofix: "!v.fix",
    silent: "r.rx_age>4.5",
    stale: 'stale("Tout")',
  })) {
    await select("scene", scene);
    await wait('state.scene==="' + scene + '"');
    await p.evaluate("for(let i=0;i<6;i++)tick()");
    await wait(check);
  }
  await select("scene", "storage");
  await click("step");
  await wait('s.mode==="fault"');
  await click("recover");
  await wait('s.mode==="sim" && v.fix');
  await panel("指令演練");
  await select("cmd", "28V_ON");
  await click("dry");
  await wait('s.commands["28V"]');
  await click("navarchive");
  await panel("文字回放");
  const br = await download("#brDownload");
  execFileSync("unzip", ["-tq", br]);
  console.log("Pages, scenarios, commands, ZIP OK");
  await panel("匯入");
  await p.setInputFiles("#sourceFile", "tests/data/loss.bin");
  await click("import");
  await wait('session.endsWith("binary")');
  const key = await p.evaluate("session");
  await click("navarchive");
  await panel("拼接");
  await click("mergeHistory");
  await wait("historyGroups.size>0");
  assert.match(await text("outlineNote"), /Burst/);
  assert.equal(await p.locator("#downloads a").count(), 2);
  await panel("任務紀錄");
  await p.click("#exports summary");
  assert(await p.isVisible("#extraDownloads a"));
  for (const link of await p.locator("#downloads a, #extraDownloads a").all()) {
    await p.waitForTimeout(250);
    const item = p.waitForEvent("download");
    await link.click();
    const dl = await item;
    const b = fs.readFileSync(await dl.path());
    assert.ok(b.length > 0, dl.suggestedFilename());
    if (dl.suggestedFilename().endsWith("-raw.bin"))
      assert.ok(b.equals(fs.readFileSync("tests/data/loss.bin")));
  }
  await p.reload();
  await wait("init");
  await click("navarchive");
  await select("sessions", key);
  await click("load");
  await wait('session.endsWith("binary") && r.id===1');
  await click("play");
  await wait("r.id>1");
  await click("live");
  await click("navarchive");
  await panel("匯入");
  await select("source", "legacy");
  await p.setInputFiles("#sourceFile", {
    name: "input.log",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "$Temp,21.50\r\n$ADC,1,2,3,4,5,6,7\r\n$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47\r\n$Team,1\r\n$Team,<b>2</b>\r\n",
    ),
  });
  await click("import");
  await wait('session.endsWith("legacy")');
  await p.evaluate("end=data.count;poll()");
  await wait("v.Tin===21.5&&v.Vbatt===2&&v.fix===1");
  await click("navlink");
  await panel("封包");
  assert.deepEqual(await p.locator("#packets tbody tr").last().locator("td").allTextContents(),
    ["$Team", "2", "$Team,<b>2</b>"]);
  await click("openMessages");
  await p.waitForSelector("#messages #messageFeed");
  assert.equal(await p.getAttribute("#navmessages", "aria-current"), "page");
  assert.ok(await p.isDisabled("#packetMessages"));
  await wait('$("messageFeed").textContent.includes("$Team,<b>2</b>")');
  assert.equal(await p.locator("#messageFeed b, #packets b").count(), 0);
  await p.evaluate("end=1;poll()");
  await wait('r.id===1 && $("messageFeed").textContent==="$Temp,21.50"');
  assert.doesNotMatch(await p.textContent("#packets"), /Team/);
  console.log("Original messages, custom counters and rewind OK");
  await p.setViewportSize({ width: 390, height: 844 });
  for (const id of [
    "flight",
    "messages",
    "settings",
    "link",
    "archive",
    "power",
    "science",
  ]) {
    await click("nav" + id);
    assert.ok(await p.evaluate("document.body.scrollWidth<=innerWidth"), id);
  }
  const oldFolder = await p.evaluate(async () => {
    const bytes = call(7, new Uint8Array(), 1, true);
    const files = [
      new File([bytes], "rx.bin"),
      new File(
        [
          "unix,offset,length,segment\n1700000000,0,9,1\n1700000002,9," +
            (bytes.length - 9) +
            ",2\n",
        ],
        "index.csv",
      ),
    ];
    const key = await indexedImport(files);
    cache.delete(key);
    const restored = await restore(key);
    const equal = restored.raw().every((b, i) => b === bytes[i]);
    let blocked = false;
    try {
      await indexedImport([
        files[0],
        new File(["unix,offset,length,segment\n1,5,10,1\n"], "index.csv"),
      ]);
    } catch {
      blocked = true;
    }
    return [
      equal,
      restored.frames.length,
      restored.rows.at(-1).wall,
      restored.index.at(-1)[3],
      blocked,
    ];
  });
  assert.deepEqual(oldFolder, [true, 12, 1700000002, 2, true]);
  await p.setViewportSize({ width: 1200, height: 950 });
  await p.evaluate(() => {
    window.transmissions = [];
    const inventory = call(
      9,
      Uint8Array.of(232, 1, 1, 42, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 1, 1, 0),
      10,
      true,
    );
    let mock = {
      async open() {
        this.readable = new ReadableStream({
          start(c) {
            c.enqueue(inventory.slice(0, 15));
            c.enqueue(inventory.slice(15));
          },
        });
        this.writable = new WritableStream({
          write(b) {
            window.transmissions.push(Array.from(b));
          },
        });
      },
      async close() {},
    };
    Object.defineProperty(navigator, "serial", {
      configurable: true,
      value: { getPorts: async () => [], requestPort: async () => mock },
    });
  });
  await click("navsettings");
  await panel("接收來源");
  await click("connect");
  await wait("s.connected && r.types?.[232]===1");
  await p.waitForTimeout(750);
  assert.equal(await p.evaluate("transmissions.length"), 0);
  await click("stop");
  await wait('s.mode==="idle"');
  await p.check("#duplex");
  await click("connect");
  await wait("transmissions.length>0");
  assert.equal(await p.evaluate("transmissions[0][3]"), 233);
  await wait("transmissions.some(b=>b[3]===231)");
  await click("stop");
  await wait('s.mode==="idle"');
  console.log("Mock Web Serial listen only and E7/E9 feedback passed");
  assert.deepEqual(errors, []);
  console.log("IndexedDB reload, exports, legacy, mobile OK");
} finally {
  await browser.close();
}
