import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const browser = await chromium.launch(
  process.env.CHROME ? { channel: "chrome" } : {},
);
try {
  const p = await browser.newPage({ offline: true });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(pathToFileURL("dist/Satellight/index.html").href);
  await p.waitForFunction("init && v.Tin===26.75");
  await p.evaluate(async () => {
    state.paused = true;
    for (let i = 0; i < 70; i++) {
      state.scene = [
        "normal",
        "nofix",
        "stale",
        "duplicate",
        "crc",
        "gap",
        "normal",
      ][i % 7];
      tick();
    }
    await poll();
  });
  const raw = await p.evaluate(() => hexOf(liveRun.raw()));
  await p.click("#linesTab");
  await p.click("#packetMessages");
  await p.waitForFunction('$("messageFeed").textContent.includes("ID 1")');
  await p.click("#clearMessages");
  assert.equal(await p.textContent("#messageFeed"), "等待訊息…");
  await p.click("#restoreMessages");
  assert.match(await p.textContent("#messageFeed"), /ID 1/);
  await p.click("#rawMessages");
  await p.click("#textView");
  await p.waitForFunction("textMode && v.Tin===26.75 && v.qw===undefined");
  assert.match(await p.textContent("#textLines"), /\$GPGGA,/);
  for (const interval of ["1", "2", "5", "10", "30", "60"]) {
    await p.selectOption("#viewStep", interval);
    for (const temp of ["18", "19", "20"]) {
      await p.selectOption("#viewTemp", temp);
      await p.waitForFunction(
        ([i, t]) =>
          !busy &&
          JSON.parse(projection.key).interval == i &&
          JSON.parse(projection.key).temp == t,
        [interval, temp],
      );
      const pair = await p.evaluate(() => {
        const files = balloonFiles(liveRun, textStep(), textTemp());
        return [
          projection.buckets.map((b) => b.lines.join("")).join(""),
          files[JSON.parse(files["manifest.json"]).rx],
        ];
      });
      assert.equal(pair[0], pair[1]);
    }
  }
  await p.setViewportSize({ width: 390, height: 844 });
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  async function download(id) {
    const result = p.waitForEvent("download");
    await p.click(id);
    return (await result).path();
  }
  const txt = fs.readFileSync(await download("#textLog"));
  const zip = await download("#textZip");
  assert.deepEqual(
    txt,
    execFileSync("unzip", ["-p", zip, "Log/SerialPortRx*"]),
  );
  await p.evaluate(async () => {
    session = liveRun.name;
    end = 1;
    await poll();
  });
  await p.waitForFunction("r.id===1 && projection.cursor===12");
  assert.match(await p.textContent("#textLines"), /\$GPGGA,080001/);
  const first = await p.textContent("#messageFeed");
  assert.match(first, /\$GPGGA,080001/);
  assert.doesNotMatch(first, /080002/);
  await p.click("#holdMessages");
  await p.evaluate(async () => {
    end = 2;
    await poll();
  });
  await p.waitForFunction("r.id===2 && projection.cursor===24");
  assert.match(await p.textContent("#textLines"), /\$GPGGA,080002/);
  assert.equal(await p.textContent("#messageFeed"), first);
  await p.click("#holdMessages");
  assert.match(await p.textContent("#messageFeed"), /080002/);
  await p.click("#binaryView");
  await p.waitForFunction("!textMode && v.qw!==undefined && r.id===2");
  assert.equal(await p.evaluate(() => hexOf(liveRun.raw())), raw);
  await p.evaluate(async () => {
    const file = create("binary");
    const bytes = call(7, enc.encode("nofix"), 1, true);
    ingest(file, bytes, 0, true);
    session = file.name;
    end = 0;
    await poll();
  });
  await p.click("#textView");
  await p.waitForFunction("textMode && v.Tsink===28.1");
  assert.equal(
    await p.evaluate("v.fix==null && v.Vbatt==null && !data.trail.length"),
    true,
  );
  assert.doesNotMatch(await p.textContent("#textLines"), /ADC|GPGGA/);
  assert.deepEqual(errors, []);
  console.log(
    "18 conversion settings, 512-frame boundaries, cursor rewind, TXT/ZIP and unchanged RX OK",
  );
} finally {
  await browser.close();
}
