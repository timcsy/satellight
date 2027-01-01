import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "satellight-class-"));
const browser = await chromium.launch(
  process.env.CHROME ? { channel: "chrome" } : {},
);
try {
  execFileSync("unzip", ["-q", "dist/Satellight-Classroom.zip", "-d", tmp]);
  const file = (name) => path.join(tmp, name);
  const url = (name) => pathToFileURL(file(name)).href;
  assert.deepEqual(
    fs.readFileSync(file("SateLink.zip")),
    fs.readFileSync("dist/SateLink.zip"),
  );
  execFileSync("unzip", ["-q", file("SateLink.zip"), "-d", tmp]);
  const lib = "SateLink/";
  assert.deepEqual(
    fs.readFileSync(file(lib + "SateLink.rev")),
    fs.readFileSync("SateLink.rev"),
  );
  for (const name of [
    "RadioTemperature",
    "TelemetryBasic",
    "TelemetryBatch",
    "Signal",
    "MultiSensor",
  ]) {
    const sketch = lib + "examples/" + name + "/" + name + ".ino";
    const source = fs.readFileSync(file(sketch), "utf8");
    assert.equal(source, fs.readFileSync("dist/arduino/" + sketch, "utf8"));
    assert(!source.includes("SENSOR,"));
    if (name === "RadioTemperature") {
      assert(source.includes("Serial2.begin(9600, SERIAL_8N1)"));
      assert(source.includes('Serial.print("SECEP,")'));
      assert(source.includes('Telemetry.print("SECEP,")'));
    }
  }
  const p = await browser.newPage({ offline: true });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  for (const width of [390, 1280]) {
    await p.setViewportSize({ width, height: 850 });
    await p.goto(url("index.html"));
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    for (const link of await p
      .locator("a")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href"))))
      assert(fs.existsSync(file(link)), link);
  }
  assert.equal(await p.locator("video").count(), 4);
  for (const v of await p.locator("video").all()) {
    await v.evaluate((video) => {
      video.preload = "metadata";
      video.load();
    });
    await p.waitForFunction(
      (video) => video.duration >= 19,
      await v.elementHandle(),
      { timeout: 8000 },
    );
  }
  await p.goto(url("Satellight/lesson.html"));
  assert(await p.locator("#sketch .cpp-keyword").count());
  await p.fill("#temp", "-0.05");
  const expected = await p.textContent("#sketch");
  assert.match(expected, /raw = -5;/);
  const download = p.waitForEvent("download");
  await p.click("#save");
  assert.equal(
    fs.readFileSync(await (await download).path(), "utf8"),
    expected + "\n",
  );
  await p.goto(url("SateLink.html"));
  assert.equal(await p.locator("#baud").inputValue(), "115200");
  await p.selectOption("#baud", "9600");
  await p.selectOption("#format", { index: 1 });
  await p
    .locator("#file")
    .setInputFiles({
      name: "class.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "SECEP,1,TEMP,26.31\r\n$Temp,0.00\r\nSECEP,3,TEMP,NA\r\n",
      ),
    });
  await p.waitForFunction(
    () => document.querySelector("#stats b").textContent === "3",
  );
  assert.match(await p.innerText("#latest"), /NA/);
  assert.deepEqual(errors, []);
  console.log(
    "Offline classroom, course ZIP, videos, sketch and text import OK",
  );
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
