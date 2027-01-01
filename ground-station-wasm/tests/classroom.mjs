import { verifyFOR } from "./for.mjs";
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
    "AutoMessage",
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
    await p.waitForURL(url("Satellight/index.html"));
    await p.waitForSelector("#nav button");
    assert.equal(await p.locator("video, #exercise, #sketch").count(), 0);
    assert.equal(await p.locator('a[href="lab.html"]').count(), 0);
  }
  await verifyFOR(p, file);
  await p.goto(url("SateLink.html"));
  assert.equal(await p.locator("#baud").inputValue(), "115200");
  await p.selectOption("#baud", "9600");
  await p.selectOption("#format", { index: 1 });
  await p.locator("#file").setInputFiles({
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
    "Offline classroom, course ZIP, mission entry and text import OK",
  );
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
