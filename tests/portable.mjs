import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const browser = await chromium.launch(
  process.env.CHROME ? { channel: "chrome" } : {},
);
try {
  const p = await browser.newPage({ offline: true });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(pathToFileURL("dist/Satellight.html").href);
  await p.waitForFunction("init && v.fix");
  if (process.env.SATELLIGHT_MAP) await p.waitForFunction("img?.night");
  assert.equal(
    await p.evaluate(
      () =>
        document.querySelectorAll("script[src],link[rel=stylesheet]").length,
    ),
    0,
  );
  const access = await p.evaluate(async () => [
    isSecureContext,
    typeof navigator.serial?.requestPort,
    navigator.serial ? (await navigator.serial.getPorts()).length : null,
  ]);
  console.log("Offline Web Serial (secure, picker, permissions)", access);
  if (process.env.CHROME)
    assert.deepEqual(access.slice(0, 2), [true, "function"]);
  await p.click("#navsettings");
  await p.evaluate(() => {
    window.opens = [];
    const device = (name) => ({
      getInfo: () => ({ usbVendorId: 0x16c0, usbProductId: 0x483 }),
      open: async function (options) {
        opens.push([name, options]);
        this.readable = new ReadableStream({
          start(c) {
            const b = call(7, new Uint8Array(), 1, true);
            c.enqueue(b.slice(0, 9));
            c.enqueue(b.slice(9));
          },
        });
      },
      close: async () => {},
    });
    window.units = [device("A"), device("B")];
    Object.defineProperty(navigator, "serial", {
      configurable: true,
      value: {
        getPorts: async () => units,
        requestPort: async () => {
          throw new DOMException("cancelled", "NotFoundError");
        },
      },
    });
  });
  await p.click("#connect");
  await p.waitForFunction('$("toast").textContent.includes("取消")');
  assert.equal(await p.evaluate("state.mode"), "sim");
  await p.click("#scan");
  await p.waitForFunction('$("ports").options.length===3');
  await p.selectOption("#ports", { index: 1 });
  await p.evaluate("units.reverse()");
  await p.fill("#baud", "115200");
  await p.click("#connect");
  await p.waitForFunction("state.connected && liveRun.frames.length===12");
  assert.deepEqual(await p.evaluate("opens"), [
    [
      "A",
      {
        baudRate: 115200,
        dataBits: 8,
        parity: "none",
        stopBits: 1,
        flowControl: "none",
      },
    ],
  ]);
  assert(
    await p.evaluate(
      "call(7,new Uint8Array(),1,true).every((b,i)=>liveRun.raw()[i]===b)",
    ),
  );
  await p.click("#stop");
  await p.waitForFunction('state.mode==="idle"');
  await p.evaluate("units.pop()");
  await p.click("#connect");
  await p.waitForFunction('$("toast").textContent.includes("已移除")');
  assert.equal(await p.evaluate("opens.length"), 1);
  assert.deepEqual(errors, []);
  console.log("Picker cancel, USB reorder, 115200 8N1, split RX, removal OK");
} finally {
  await browser.close();
}
