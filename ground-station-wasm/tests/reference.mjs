import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const {
  instance: { exports: m },
} = await WebAssembly.instantiate(
  fs.readFileSync(
    "../../SateLink/station/target/wasm32-unknown-unknown/release/satelink.wasm",
  ),
);
function read(bytes) {
  const p = m.input(bytes.length);
  new Uint8Array(m.memory.buffer, p, bytes.length).set(bytes);
  const start = m.run();
  return new TextDecoder().decode(
    new Uint8Array(m.memory.buffer, start, m.size()),
  );
}
for (const l of fs
  .readFileSync("tests/data/reference.txt", "utf8")
  .trim()
  .split("\n")) {
  const [file, count, , fec, hash] = l.split(" "),
    path = "tests/data/" + file;
  const raw = fs.readFileSync(path),
    csv = read(raw),
    lines = csv.trim().split("\n");
  assert.equal(lines[0].split(",").at(-1), fec);
  const rows = lines.filter((x) => !x.startsWith("#"));
  assert.equal(
    rows.join("\n") + "\n",
    execFileSync("../../SateLink/station/target/release/satelink", [path], {
      encoding: "utf8",
      maxBuffer: 4e6,
    }),
  );
  rows.shift();
  const e4 = rows.filter((r) => +r.split(",")[2] <= 5);
  const digest = createHash("sha256")
    .update(
      e4
        .map((x) => x.replace(/,+$/, ""))
        .sort()
        .join("\n") + "\n",
    )
    .digest("hex");
  console.log(file, e4.length, digest === hash);
  assert.equal(e4.length, +count);
  assert.equal(digest, hash);
  const corrupt = Buffer.from(raw);
  corrupt[10] ^= 1;
  assert.ok(+read(corrupt).split(",")[2] > 0);
}
