import fs from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { feedback } from "../../../SateLink/station/client.mjs";
const mission = "target/";
const wasm = fs.readFileSync(
  mission + "wasm32-unknown-unknown/release/satellight_mission.wasm",
);
const {
  instance: { exports: m },
} = await WebAssembly.instantiate(wasm);
function run(op, data, t = 0, raw = false) {
  const p = m.request(data.length);
  new Uint8Array(m.memory.buffer, p, data.length).set(data);
  const ptr = m.execute(op, t),
    out = Buffer.from(new Uint8Array(m.memory.buffer, ptr, m.length()));
  return raw ? out : JSON.parse(out);
}
let logs = 0;
for (const [key, files] of Object.entries(
  JSON.parse(fs.readFileSync("tests/br-reference.json")),
)) {
  const name = key.slice(0, key.lastIndexOf("-")),
    interval = +key.split("-").at(-1);
  const input = Buffer.concat([
    Buffer.from(JSON.stringify({ interval, temp: 18, simulated: true }) + "\n"),
    fs.readFileSync("tests/data/" + name + ".bin"),
  ]);
  const result = run(8, input);
  for (const [file, hash] of Object.entries(files)) {
    const s = file.startsWith("Log/Serial")
      ? result.raw
      : file.startsWith("Log/GPGGA")
        ? result.gps
        : file.startsWith("Log/BR")
          ? result.parts[+file.slice(-7, -4)]
          : result.timeline;
    assert.equal(
      createHash("sha256").update(s).digest("hex"),
      hash,
      key + " " + file,
    );
    logs++;
  }
}
console.log("BalloonReceiver", logs, "files exact");
for (const f of fs
  .readdirSync("tests/data")
  .filter((n) => n.endsWith(".bin"))) {
  const path = "tests/data/" + f,
    bytes = fs.readFileSync(path);
  const native = (arg) =>
    execFileSync(mission + "release/satellight-mission", [arg, path], {
      maxBuffer: 16000000,
    });
  for (const [op, arg] of [
    [0, "frames"],
    [5, "rebuild"],
    [6, "history"],
  ])
    assert.ok(native(arg).equals(run(op, bytes, 0, true)), f + arg);
  const live = run(0, bytes);
  run(4, []);
  let packets = [];
  for (let i = 0; i < bytes.length; i += 97)
    packets.push(...run(1, bytes.slice(i, i + 97)).frames);
  assert.deepEqual(packets, live.frames);
  console.log(f, packets.length, "frames");
}
const link = await feedback(
  fs.readFileSync(
    "../../SateLink/station/target/wasm32-unknown-unknown/release/satelink.wasm",
  ),
);
const frame = (k, p, n) => run(9, [k, 1, ...p], n, true);
const item = [128, 7, 1, 16, 0, 0, 32, 1, 2, 3, 4];
let crc = 65535;
for (const b of [...item, 1]) {
  crc ^= b << 8;
  for (let j = 0; j < 8; j++)
    crc = ((crc << 1) ^ (crc & 32768 ? 4129 : 0)) & 65535;
}
const page = frame(
  232,
  [1, 42, 0, 0, 0, 232, 3, 0, 0, 0, 0, 128, 7, crc & 255, crc >> 8],
  2,
);
assert.equal(link(page.slice(0, 17), 0, true).length, 0);
assert.equal(run(10, link(page.slice(17), 10))[5], "2a00000001000000");
assert.equal(run(10, link(frame(228, item, 1), 250))[5], "2a00000000000000");
assert.equal(run(10, link([], 2000))[3], 231);
console.log("WASM feedback E7/E8/E9 OK");
