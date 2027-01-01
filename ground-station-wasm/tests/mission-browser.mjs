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
  await open("lesson");
  for (const raw of [-32768, 0, 32767, 2750]) {
    const temp = (raw / 100).toFixed(2);
    await fill("temp", temp);
    await fill("line", "$Temp," + temp);
    await click("encode");
    assert.ok(await p.isVisible("#encoded"));
  }
  await fill("quiz", "12 FF FF");
  await fill("answer", "$Temp,-0.01");
  await click("check");
  assert.match(await text("result"), /正確/);
  const tasks = JSON.parse(
    fs.readFileSync("web/workshop.json"),
  );
  for (const [i, [, , ans]] of tasks.entries()) {
    await select("exercise", String(i));
    await fill("attempt", ans);
    await click("mark");
    assert.equal(await text("evaluation"), "正確");
  }
  console.log("Workshop", tasks.length, "lesson OK");
  await open("lab");
  async function send(id = "run") {
    await click(id);
    assert.match(await text("status"), /完成|已套用/);
    await click("reveal");
    return p.evaluate("current.data");
  }
  await send();
  await select("direction", "up");
  await fill("message", "PING");
  await p.check("#ping");
  assert.equal((await send()).rx[1].status, "PONG");
  await fill("listen", "3");
  assert.equal((await send()).rx.length, 0);
  await fill("listen", "1");
  await select("task", "hello");
  await fill("header", "SECEP");
  await select("scene", "loss");
  assert.equal((await send()).unique, 7);
  await select("task", "temp");
  await select("scene", "duplicate");
  assert.equal((await send()).unique, 10);
  await select("task", "monitor");
  await select("scene", "normal");
  await fill("header", "$Temp");
  await fill("tag", "$Temperature");
  await p.check("#integer");
  await fill("raw", "250");
  const old = await send();
  assert.equal(old.rx[0].hit, false);
  await fill("header", "$Temperature");
  await fill("gain", "0.01");
  await fill("bias", "-1");
  await fill("raw", "700");
  const review = await send("review");
  assert.deepEqual(old.tx, review.tx);
  assert.equal(review.rx[0].value, 1.5);
  await fill("gain", "1");
  await fill("bias", "0");
  await select("task", "adc");
  await fill("header", "$ADC");
  await fill("column", "3");
  assert.equal((await send()).rx[0].value, 7.9);
  await select("task", "gps");
  await p.check("#practice");
  await fill("port1", "Serial");
  assert.equal((await send()).rx.length, 0);
  await fill("port2", "RF_UART");
  await fill("header", "$GPGGA");
  assert.equal((await send()).rx.filter((x) => x.point).length, 10);
  if (process.env.SATELLIGHT_MAP) {
    await wait('!document.getElementById("png").disabled');
    assert.equal(fs.readFileSync(await download("#png"))[0], 137);
  }
  await p.uncheck("#practice");
  await select("tx", "bin");
  assert.equal((await send()).rx[0].hit, false);
  await select("rx", "bin");
  for (const [task, kind] of Object.entries({
    gps: 32,
    hello: 225,
    adc: 64,
    temp: 35,
    monitor: 35,
    chat: 224,
  })) {
    await select("task", task);
    await select("kind", String(kind));
    const d = await send();
    assert.ok(d.rx[0].hit, task);
  }
  await select("task", "gps");
  await select("scene", "nofix");
  assert.ok(!(await send()).rx[0].point);
  console.log("J/K lab, raw replay, text/binary OK");
  await open("index");
  await wait("init && v.Tin===26.75 && v.fix");
  if (process.env.SATELLIGHT_MAP) {
    assert.equal(await p.evaluate("Object.keys(info.maps).length"), 9);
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
  await click("navpower");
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
  await select("cmd", "28V_ON");
  await click("dry");
  await wait('s.commands["28V"]');
  await click("navarchive");
  const br = await download("#brDownload");
  execFileSync("unzip", ["-tq", br]);
  console.log("Pages, scenarios, commands, ZIP OK");
  await p.setInputFiles("#sourceFile", "tests/data/loss.bin");
  await click("import");
  await wait('session.endsWith("binary")');
  const key = await p.evaluate("session");
  await click("navarchive");
  await click("mergeHistory");
  await wait("historyGroups.size>0");
  assert.match(await text("outlineNote"), /Burst/);
  for (const link of await p.locator("#downloads a").all()) {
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
  await select("source", "legacy");
  await p.setInputFiles("#sourceFile", {
    name: "input.log",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "$Temp,21.50\r\n$ADC,1,2,3,4,5,6,7\r\n$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47\r\n",
    ),
  });
  await click("import");
  await wait('session.endsWith("legacy")');
  await p.evaluate("end=data.count;poll()");
  await wait("v.Tin===21.5&&v.Vbatt===2&&v.fix===1");
  await p.setViewportSize({ width: 390, height: 844 });
  for (const id of [
    "flight",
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
