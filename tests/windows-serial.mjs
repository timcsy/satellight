// Cross-check saved Windows CI evidence without a driver or the old EXE.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const hash = (b) => createHash("sha256").update(b).digest("hex");
assert(
  process.argv.length > 2,
  "Pass one or more unpacked serial CI artifact folders",
);
for (const dir of process.argv.slice(2)) {
  const get = (name) => fs.readFileSync(path.join(dir, name));
  const json = (name) => JSON.parse(get(name));
  const lines = (name) =>
    get(name)
      .toString()
      .trim()
      .split(/\r?\n/)
      .map((s) => JSON.parse(s));
  const files = fs.readdirSync(dir).sort();
  const group = (prefix) =>
    files.filter((f) => f.startsWith(prefix) && f.endsWith(".log")).map(get);
  const rx = group("SerialPortRx"),
    br = group("BR_");
  const input = get("input.bin"),
    web = get("web.bin"),
    replay = json("replay.json");
  const snapshots = lines("web.jsonl");
  const webParts = new Map();
  let offset = 0;
  for (const [t, pos, n, part] of replay.index) {
    assert(Number.isFinite(t));
    assert.equal(pos, offset);
    webParts.set(part, (webParts.get(part) || 0) + n);
    offset += n;
  }
  assert.equal(offset, web.length);
  const compare = (data) => {
    let first = 0;
    while (
      first < input.length &&
      first < data.length &&
      input[first] === data[first]
    )
      first++;
    return {
      bytes: data.length,
      firstDifference: input.equals(data) ? null : first,
      sha256: hash(data),
    };
  };
  const nativeBR = Buffer.concat(br);
  const controls = new Map(
    [
      ...get("1/final_monitor.txt")
        .toString()
        .matchAll(/'Static', (\d+), '([^']*)', 1, 1/g),
    ].map(([, id, value]) => [+id, value]),
  );
  const messages = json("live.json");
  assert.deepEqual(messages, json("last.json"));
  assert.deepEqual(messages, [
    "National Cheng Kung University",
    "BalloonReceiver Software Version: 1.03.03",
  ]);
  const receivedBeforeClose = replay.lines.slice(0, -1);
  const temp = receivedBeforeClose.filter((line) => line.startsWith("$Temp,"));
  const counts = [501, 502, 503].map((id) => Number(controls.get(id)));
  assert.equal(
    Number.parseFloat(controls.get(504)),
    Number(temp.at(-1).split(",")[1]),
  );
  const hotplug = path.basename(dir).endsWith("-live");
  const expectedTail = Buffer.from("$Temp,30.75,\r\n$unfinished,42");
  assert(input.subarray(-expectedTail.length).equals(expectedTail));
  if (hotplug) {
    assert.match(
      get("1/split_value.txt").toString(),
      /'Static', 504, '123\.0000 C'/,
    );
    assert.equal(replay.stats.truncated, 1);
    assert(!replay.lines.includes("$Temp,123"));
    assert(replay.lines.includes("$Temp,24.50,"));
    assert.deepEqual(counts, [1, 1, 3]);
    assert(
      nativeBR.equals(input) ||
        nativeBR.equals(input.subarray(0, -expectedTail.length)),
    );
  } else {
    assert.deepEqual(
      counts,
      ["$GPGGA", "$ADC", "$Temp"].map(
        (t) => receivedBeforeClose.filter((l) => l.startsWith(t + ",")).length,
      ),
    );
    assert(br.length >= 2 && webParts.size >= 2);
    assert(input.equals(nativeBR));
  }
  assert.equal(replay.values.Tin, 30.75);
  assert.equal(get("transport.txt").toString(), "Chromium Web Serial COM9");
  assert.equal(
    get(files.find((x) => x.startsWith("GPGGA_"))).toString(),
    replay.lines.find((s) => s.startsWith("$GPGGA,")).replace(/,(?=,)/g, ",0") +
      "\r\n",
  );
  const timing = fs.existsSync(path.join(dir, "timing.json"))
    ? json("timing.json")
    : null;
  const stats = {
    nativeCountersBeforeFinalSend: counts,
    nativeBRMissingBytes: input.length - nativeBR.length,
    closeDelayMs: timing
      ? {
          native: Math.round((timing[1] - timing[0]) * 1000),
          web: Math.round(json("close.json")[0] - timing[0] * 1000),
        }
      : null,
    artifact: path.basename(dir),
    transport: get("transport.txt").toString(),
    input: compare(input),
    nativeRX: compare(Buffer.concat(rx)),
    nativeBR: compare(Buffer.concat(br)),
    web: compare(web),
    webParts: [...webParts],
    nativeParts: br.map((x) => x.length),
    observedDisconnect: snapshots.some((s) => s[1] === false),
    receivedLines: replay.lines?.length,
    lastTemperature: replay.values.Tin,
    messages: json("live.json").slice(0, 8),
    finalMessages: json("last.json").slice(-5),
    rotation: lines("rotation.jsonl").filter(([id]) =>
      ["first", "before", "closed"].includes(id),
    ),
  };
  console.log(JSON.stringify(stats, null, 2));
  assert(web.equals(input), "IndexedDB replay mismatch");
  assert(Buffer.concat(rx).equals(input), "SerialPortRx mismatch");
}
