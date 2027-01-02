import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import assert from "node:assert/strict";
import { feedback } from "../../../SateLink/station/client.mjs";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "satelink-"));
const unzip = (p, k) => execFileSync("unzip", ["-p", "history/" + p, k]);
fs.writeFileSync(
  temp + "/flight.cpp",
  unzip("research-2e0c984.zip", "ground-station/recovery_replay.cpp"),
);
fs.copyFileSync("tests/data/source.bin", temp + "/source.bin");
execFileSync("c++", [
  "-std=c++11",
  "-O2",
  "-Idist/arduino/SateLink/src",
  temp + "/flight.cpp",
  "-o",
  temp + "/flight",
]);
const link = await feedback(
  fs.readFileSync(
    "../../SateLink/station/target/wasm32-unknown-unknown/release/satelink.wasm",
  ),
);
const [fields, ...cases] = unzip(
  "releases/SateLink-0.15.0-simulation.zip",
  "*/main/metrics.csv",
)
  .toString()
  .trim()
  .split(/\r?\n/)
  .map((x) => x.split(","));
let n = 0,
  diff = 0;
for (const row of cases) {
  const r = Object.fromEntries(fields.map((k, i) => [k, +row[i]]));
  const pattern = JSON.parse(fs.readFileSync("tests/reverse-vectors.json"))[
    r.seed
  ];
  let tick = 0;
  const proc = spawn(
    temp + "/flight",
    [r.rate, r.loss, r.gap, r.mode, r.seed, "pipe"],
    { cwd: temp, stdio: ["pipe", "pipe", "inherit"] },
  );
  const done = once(proc, "close");
  let t = 1080000,
    up = 0,
    left = Buffer.alloc(0);
  for await (const chunk of proc.stdout) {
    left = Buffer.concat([left, chunk]);
    while (
      t < 1320000 &&
      left.length >= 4 &&
      left.length >= 4 + left.readUInt32LE()
    ) {
      const end = 4 + left.readUInt32LE(),
        feedback = Buffer.from(link(left.subarray(4, end), t, t === 1080000));
      left = left.subarray(end);
      up += feedback.length;
      const out = [Buffer.alloc(4)];
      for (let i = 0; i < feedback.length;) {
        const k = feedback[i + 3],
          j = i + 21 + feedback.readUInt16LE(i + 17);
        const mute = t >= 1140000 && t < 1200000;
        const drop =
          r.reverse === 10
            ? pattern[tick] === "A"
            : r.reverse === 30
              ? pattern[tick] !== "."
              : false;
        tick++;
        if (!(
          drop ||
          r.reverse === 100 ||
          (r.reverse === 101 && mute) ||
          (k === 233 && (r.reverse === 102 || (r.reverse === 103 && mute))) ||
          (t >= 1105400 && t < 1105400 + r.gap * 1000)
        ))
          out.push(feedback.subarray(i, j));
        i = j;
      }
      const response = Buffer.concat(out);
      response.writeUInt32LE(response.length - 4);
      proc.stdin.write(response);
      t += 500;
    }
  }
  assert.equal((await done)[0], 0);
  assert.equal(t, 1320000);
  const keys = [
    "inventory_B",
    "pages",
    "ack",
    "asked",
    "retry",
    "abandoned",
    "tx_B",
    "rx_B",
    "blocked",
    "lost",
    "parity_B",
    "copy_B",
    "replay_B",
    "gps_p95_ms",
    "up_B",
  ];
  const metrics = [...left.toString().trim().split(/\s+/).map(Number), up];
  const delta = keys.filter((k, i) => r[k] !== metrics[i]);
  if (delta.length && ++diff <= 3)
    console.log(
      "mismatch",
      row.slice(0, 6),
      delta.map((k) => [k, r[k], metrics[keys.indexOf(k)]]),
    );
  n++;
  if (n % 60 === 0) console.log(n, diff);
}
fs.rmSync(temp, { recursive: true, force: true });
console.log("Full transport comparison", n, "runs", diff, "mismatches");
assert.equal(n, 366);
assert.equal(diff, 0);
