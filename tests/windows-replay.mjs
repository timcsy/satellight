// Consume private Windows CI artifacts locally, without redistributing the EXE.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
assert(process.argv.length > 2, "Provide unpacked evidence directories");
const browser = await chromium.launch(
  process.env.CHROME ? { channel: "chrome" } : {},
);
try {
  const p = await browser.newPage({ offline: true });
  p.on("pageerror", (e) => console.error(e));
  await p.goto(pathToFileURL("dist/Satellight/index.html").href);
  await p.waitForFunction("init && v.fix");
  for (const dir of process.argv.slice(2)) {
    const read = (file) => fs.readFileSync(path.join(dir, file));
    const input = read("input.bin");
    const saved = await p.evaluate(
      async ({ raw, counter, monitor }) => {
        const rec = create("legacy", {
          config: { ...config, br: { counter, monitor }, brLive: true },
        });
        const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
        for (let i = 0; i < bytes.length; i += 997)
          ingest(rec, bytes.slice(i, i + 997), 1700000000 + i / 960, true);
        session = rec.name;
        end = rec.rows.length;
        selectPane("lines");
        await poll();
        const files = balloonFiles(rec);
        const full = create("legacy", {
          config: { ...rec.config, brLive: false, requireLF: true },
        });
        ingest(full, bytes, 1700000000, true);
        if (
          JSON.stringify(full.originalLines) !==
          JSON.stringify(rec.originalLines)
        )
          throw Error("COM and file differ");
        $("systemMessages").setAttribute("aria-pressed", "true");
        renderMessages();
        const system = $("messageFeed").textContent;
        $("systemMessages").setAttribute("aria-pressed", "false");
        renderMessages();
        $("brCompare").checked = true;
        renderBR();
        const getBytes = (prefix) =>
          btoa(
            Object.keys(files)
              .filter((k) => k.startsWith("Log/" + prefix))
              .sort()
              .map((k) => {
                const b =
                  typeof files[k] === "string"
                    ? enc.encode(files[k])
                    : files[k];
                return Array.from(b, (c) => String.fromCharCode(c)).join("");
              })
              .join(""),
          );
        const last = rec.rows.at(-1);
        return {
          system,
          feed: $("messageFeed").textContent,
          compat: brDisplay(rec, rec.total),
          displayGps: comparison.gps,
          counters: rec.br.counters
            .map((name, i) => (name ? [name, last.brCounts[i]] : null))
            .filter(Boolean),
          fields: rec.br.fields
            .filter(Boolean)
            .map((f) => [f.title, last.v[f.key], f.unit]),
          stats: rec.stats,
          count: rec.total,
          gps: [last.v.utc_time, last.v.altitude_msl_m],
          message: rec.originalLines,
          rx: getBytes("SerialPortRx"),
          br: getBytes("BR_"),
          gga: getBytes("GPGGA_"),
        };
      },
      {
        raw: input.toString("base64"),
        counter: read("br_counter.cfg").toString(),
        monitor: read("br_monitor.cfg").toString(),
      },
    );
    const { rx, br, gga, message, system, feed, compat, ...overview } = saved;
    const controls = new Map(
      [
        ...read("after_file.txt")
          .toString()
          .matchAll(/'Static', (\d+), '([^']*)', 1, 1/g),
      ].map(([, id, val]) => [+id, val]),
    );
    if (fs.existsSync(path.join(dir, "controls0.txt"))) {
      const list = read("controls0.txt")
        .toString()
        .split(/\r?\n/)
        .filter((s) => /^\d+ /.test(s))
        .map((s) => s.replace(/^\d+ /, ""));
      assert.equal(list.length, 2);
      for (const line of list) assert.ok(system.includes(line), line);
    }
    assert.equal(feed, message.slice(-200).join("\n"));
    assert.equal(controls.get(303), saved.displayGps.utc_time);
    assert.equal(controls.get(305), saved.displayGps.altitude_msl_m.toFixed(1));
    let id = 501;
    for (const [name, value] of saved.counters)
      assert.equal(controls.get(id++), value ? String(value) : "", name);
    for (const [name, value, note] of compat) {
      if (note.includes("空單位")) continue;
      const native = controls.get(id++);
      assert.equal(native, value, name);
    }
    console.log("compat", JSON.stringify(compat));
    console.log(path.basename(dir), JSON.stringify(overview));
    assert.deepEqual(
      message,
      input.toString().split(/\r?\n/).slice(0, -1).filter(Boolean),
    );
    assert.ok(input.equals(Buffer.from(rx, "base64")));
    for (const [prefix, result] of [
      ["BR_", br],
      ["GPGGA_", gga],
      ["SerialPortRx", rx],
    ]) {
      const native = Buffer.concat(
        fs
          .readdirSync(dir)
          .filter((k) => k.startsWith(prefix) && k.endsWith(".log"))
          .sort()
          .map(read),
      );
      if (!native.length && prefix === "SerialPortRx") {
        console.log("No native serial output (file playback)");
        continue;
      }
      const ours = Buffer.from(result, "base64");
      console.log(prefix, native.length, ours.length, native.equals(ours));
      if (!native.equals(ours)) process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
}
