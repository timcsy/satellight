// Run only against a disposable local test DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const origin = "http://127.0.0.1:" + (process.env.TEST_PORT || 39172),
  url = origin + "/api/missions";
const key = process.env.STATION_WRITE_TOKEN,
  read = process.env.STATION_READ_TOKEN;
assert(key && read && read !== key);
const request = (token, body, search = "") =>
  fetch(url + search, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
assert.equal((await request("wrong")).status, 401);
assert.equal((await request(read, {})).status, 401);
const id = new Date().toISOString().replace(/\D/g, "") + "-1234abcd-sim";
const row = {
  id,
  source: "sim",
  start: Date.now(),
  settings: { units: "test" },
  pos: 0,
  idx: [[11, 0, 3, 1, 0]],
  payload: "AQID",
};
assert.equal(
  (await request(key, { ...row, pos: 4, idx: [[11, 4, 3, 1, 4]] })).status,
  409,
);
assert.equal((await request(key, { ...row, idx: [] })).status, 400);
const writes = await Promise.all([request(key, row), request(key, row)]);
assert.deepEqual(
  writes.map((x) => x.status),
  [200, 200],
);
assert.equal((await request(key, { ...row, payload: "BAUG" })).status, 409);
assert.equal(
  (await (await request(read, null, "?id=" + id)).json()).payload,
  row.payload,
);
console.log("Roles, gap rejection, concurrent duplicate, collision OK");
const browser = await chromium.launch(
  process.env.CHROME ? { channel: "chrome" } : {},
);
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(origin);
  await p.waitForFunction(
    'document.querySelector("iframe").contentWindow.station?.snapshot()?.sample',
  );
  const f = p.frames().find((f) => f.url().endsWith("station.html"));
  await f.evaluate(async () => {
    state.paused = true;
    for (let i = 0; i < 850; i++) tick();
    await poll();
  });
  const tab = (name) => p.getByRole("button", { name, exact: true }).click();
  await tab("學生儀表板");
  await p.waitForSelector(".cards article");
  assert.equal(await p.locator(".cards article").count(), 6);
  await p.waitForTimeout(600);
  fs.mkdirSync("dist/check", { recursive: true });
  await p.screenshot({ path: "dist/check/student.png" });
  await f.evaluate('state.scene="nofix";tick()');
  await p.waitForFunction('document.querySelector("[data-quality=invalid]")');
  await f.evaluate('state.scene="normal";tick()');
  const mission = await f.evaluate("liveRun.name");
  await tab("任務保存");
  await p.locator(".cloud select").selectOption(mission);
  await p.locator("[type=password]").fill(key);
  await p.context().setOffline(true);
  await tab("開始同步");
  await p.getByText(/5 秒後重試/).waitFor();
  await f.evaluate("tick();tick()");
  await p.context().setOffline(false);
  await p.getByText(/監看後續資料/).waitFor();
  const bytes = Buffer.from(await f.evaluate("Array.from(liveRun.raw())"));
  const index = await f.evaluate("liveRun.index");
  await tab("停止同步");
  await tab("開始同步");
  await p.getByText(/監看後續資料/).waitFor();
  await tab("停止同步");
  await p.locator("[type=password]").fill(read);
  await tab("讀取雲端清單");
  const item = p
    .locator(".cloud article:has(button:text-is('下載原始包'))")
    .filter({ hasText: mission })
    .last();
  const [dl] = await Promise.all([
    p.waitForEvent("download"),
    item.locator("button").click(),
  ]);
  const part = (file) =>
    execFileSync("unzip", ["-p", dlpath, file], { maxBuffer: 2000000 });
  const dlpath = await dl.path();
  assert.deepEqual(part("rx.bin"), bytes);
  assert.deepEqual(
    part("index.csv")
      .toString()
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((x) => x.split(",").map(Number)),
    index,
  );
  assert.equal(JSON.parse(part("manifest.json")).source, "sim");
  await p.locator("[type=password]").fill("");
  await tab("地面站");
  await f.click("#textView");
  await f.waitForFunction(
    'textMode && $("textLines").textContent.includes("$GPGGA")',
  );
  await tab("學生儀表板");
  await p.getByText(/衍生文字/).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Dashboard, offline retry, verified restart, ZIP RX and index, BalloonReceiver text OK",
    bytes.length,
  );
} finally {
  await browser.close();
}
