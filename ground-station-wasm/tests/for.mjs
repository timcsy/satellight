import fs from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { split, cat } from "../../../SateLink/tests/radio.mjs";
import { feedback } from "../../../SateLink/station/client.mjs";

// Use the unpacked student library and the actual offline mission page.
export async function verifyFOR(page, file) {
  const mock = "../../SateLink/tests/print";
  const harness = fs.readFileSync(mock + "/student.cpp", "utf8");
  const sketch = fs.readFileSync(
    file("SateLink/examples/AutoMessage/AutoMessage.ino"),
    "utf8",
  );
  const adc = sketch.replace(
    /  float temperature[^]*?  digitalWrite/,
    `  int i = tick / 100;
  Telemetry.print("$ADCx,");
  for (int j=0; j<12; j++) {
    int x = 2000 + j*7 + ((i+j)%2 ? 255 : 0);
    if (j==11) Telemetry.println(x);
    else { Telemetry.print(x); Telemetry.print(","); }
  }
  digitalWrite`,
  );
  const src = file("adc.cpp");
  fs.writeFileSync(
    src,
    harness.replace(/^#include ".*AutoMessage.ino"$/m, () => adc),
  );
  for (const flag of [0, 1])
    execFileSync("c++", [
      "-std=c++11",
      "-O2",
      "-DBINARY_MODE=" + flag,
      "-I" + mock,
      "-I" + file("SateLink/src"),
      src,
      "-o",
      file("adc" + flag),
    ]);
  const run = (flag, input = Buffer.alloc(0)) =>
    execFileSync(file("adc" + flag), [], { input });
  const rows = Array.from(
    { length: 1800 },
    (_, i) =>
      "$ADCx," +
      Array.from(
        { length: 12 },
        (_, j) => 2000 + j * 7 + ((i + j) % 2) * 255,
      ).join(",") +
      "\r\n",
  );
  assert.equal(run(0).toString(), rows.join(""));
  const offline = run(1);
  const ack = await feedback(
    fs.readFileSync("../../SateLink/dist/satelink.wasm"),
  );
  const steady = run(1, ack(split(offline)[0].b, 0));
  const frames = split(steady);
  const batches = frames.filter(
    (f) => [246, 253].includes(f.k) && f.b[23] >> 4 === 3,
  );
  assert.equal(batches.length, 450);
  async function decode(bytes) {
    return page.evaluate(
      (b) => {
        const files = balloonFiles(
          { mode: "sim", name: "adc", start: 0, raw: () => Uint8Array.from(b) },
          1,
          18,
        );
        const meta = JSON.parse(files["manifest.json"]);
        return { meta, text: files[meta.rx], timeline: files["timeline.csv"] };
      },
      [...bytes],
    );
  }
  async function verify(bytes, missing = []) {
    const { meta, text, timeline } = await decode(bytes);
    const kept = rows.map((_, i) => i).filter((i) => !missing.includes(i));
    assert.equal(meta.custom, kept.length);
    assert.equal(meta.pending, 0);
    assert.equal(text, kept.map((i) => rows[i]).join(""));
    assert.deepEqual(
      timeline
        .trim()
        .split("\r\n")
        .slice(1)
        .map((line) => Number(line.split(",")[0])),
      kept.map((i) => 100 * (i - kept[0])),
    );
  }
  await verify(offline);
  await verify(steady);
  const drop = batches[60];
  const missing = Array.from({ length: drop.n }, (_, i) => drop.ms / 100 + i);
  await verify(cat(frames.filter((f) => f !== drop)), missing);
  const damaged = Buffer.from(steady);
  damaged[steady.indexOf(drop.b) + 30] ^= 1;
  await verify(damaged, missing);
  const late = frames.filter((f) => f.ms >= 5000);
  assert((await decode(cat(late.slice(0, 10)))).meta.pending > 0);
  await verify(
    cat(late),
    rows.map((_, i) => i).filter((i) => i * 100 < late[0].ms),
  );
  const station = await page.context().browser().newPage({ offline: true });
  await station.goto(new URL("../SateLink.html", page.url()).href);
  await station.setInputFiles("#file", {
    name: "adc.bin",
    mimeType: "application/octet-stream",
    buffer: steady,
  });
  await station.waitForFunction(() =>
    document.querySelector("#msgCount").textContent.includes("自訂 1800"),
  );
  for (const [id, expected] of [
    ["msgDownload", run(0)],
    ["raw", steady],
  ]) {
    const [download] = await Promise.all([
      station.waitForEvent("download"),
      station.evaluate((id) => document.getElementById(id).click(), id),
    ]);
    assert.deepEqual(fs.readFileSync(await download.path()), expected);
  }
  await station.close();
  console.log(
    "FOR 1800 rows, 450 batches, loss, CRC, late join OK",
    steady.length,
    offline.length,
  );
}
