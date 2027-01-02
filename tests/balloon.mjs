import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const b = await chromium.launch(
  process.env.CHROME ? { channel: "chrome" } : {},
);
try {
  const p = await b.newPage({ offline: true });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(7000);
  const wait = (expr) => p.waitForFunction(expr),
    run = (expr) => p.evaluate(expr);
  const click = (id) => p.click("#" + id);
  const panel = (name) => p.getByRole("button", { name, exact: true }).click();
  await p.goto(pathToFileURL("dist/Satellight/index.html").href);
  await wait("init && v.fix");
  await click("navsettings");
  await panel("文字設定");
  const dir =
    process.env.SATELLIGHT_MAP &&
    path.resolve(process.env.SATELLIGHT_MAP, "../Monitor");
  const files = ["br_counter.cfg", "br_monitor.cfg"];
  if (dir && fs.existsSync(path.join(dir, files[0]))) {
    await p.setInputFiles(
      "#brFiles",
      files.map((f) => path.join(dir, f)),
    );
    await wait('$("brResult").textContent.includes("已載入")');
    await click("brSave");
    assert.match(await p.textContent("#brResult"), /3 個計數器 · 8 個欄位/);
    assert.deepEqual(
      await run(`(()=>{
    const a=create("legacy");
    ingest(a,enc.encode("$Temp,26.31,\\n$ADC,1,2,3,4,5,6,7,\\n"),1,true);
    return [a.v["monitor.0"],a.v["monitor.8"],a.brCounts.filter(Boolean)];
   })()`),
      [26.31, 7, [1, 1]],
    );
    console.log("Workshop files OK");
  }
  await click("brDefault");
  await p.fill("#brMonitor", "AA,31,1,0,C,bad,3,");
  await click("brSave");
  assert.match(await p.textContent("#brResult"), /第 1 行/);
  await click("brDefault");
  await click("brSave");
  await panel("接收來源");
  await run(() => {
    window.opens = [];
    const mock = {
      async open(opts) {
        opens.push(opts);
        this.readable = new ReadableStream({
          start(c) {
            window.feed = c;
          },
        });
      },
      get writable() {
        throw Error("Text mode touched writer");
      },
      async close() {},
    };
    Object.defineProperty(navigator, "serial", {
      value: { getPorts: async () => [], requestPort: async () => mock },
    });
  });
  await p.check("#duplex");
  await p.selectOption("#serialFormat", "text");
  assert(await p.isDisabled("#duplex"));
  await click("connect");
  await wait("state.connected && liveRun.config.brLive");
  const put = (str) => p.evaluate((s) => feed.enqueue(enc.encode(s)), str);
  await put("SECEP,1,Hello World\r");
  assert.equal(await run("liveRun.rows.length"), 0);
  await put("\nSECEP,2,TEMP,26.31\r\n$Temp,28\n$ADC,1,2,3,4,5,6,7\n");
  await wait("v.Tin===28 && v.Vbatt===2 && r.total===4");
  assert.equal(await run('liveRun.rows[1].v["monitor.11"]'), 26.31);
  assert.equal(await run("opens[0].baudRate"), 9600);
  assert.equal(await run("station.snapshot().timeBasis"), "receive");
  await click("navlink");
  await panel("文字監控");
  assert.match(await p.textContent("#brTotals"), /SECEP · 2/);
  assert.match(await p.textContent("#brValues"), /26.3100C/);
  await put("SECEP,3,TEMP,NA\n");
  await wait('v.Tin===null && v["monitor.11"]===null');
  await run(
    `feed.enqueue(enc.encode(nmeaBody("GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,")+"\\n"))`,
  );
  await wait("v.fix===1 && v.altitude_msl_m===545.4");
  await put("$GPGGA,1*00\n");
  await wait("v.fix===0 && r.stats.malformed===1");
  await run(
    `feed.enqueue(enc.encode(nmeaBody("GNRMC,123520,A,4807.038,S,01131.000,W,0,0,010126,,,A")+"\\n"))`,
  );
  await wait("v.fix===1 && v.latitude<0 && v.longitude<0");
  await put("BAD,未知\n$Temp,12");
  await run("feed.close()");
  await wait("opens.length===2 && state.connected");
  await put("3\n$Temp,4\r\n$Temp,5");
  await wait("v.Tin===4 && r.total===11");
  assert.equal(await run("liveRun.originalLines.at(-2)"), "3");
  await click("navmessages");
  await click("systemMessages");
  assert.match(await p.textContent("#messageFeed"), /串口連線.*串口中斷.*串口連線/s);
  await click("rawMessages");
  assert.match(await p.textContent("#messageFeed"), /BAD,未知\n3\n\$Temp,4/);
  assert.ok(await p.isDisabled("#packetMessages"));
    await p.evaluate(() => Promise.all(document.getElementById("messageModes").getAnimations({subtree:true}).map(a => a.finished)));
  await p.screenshot({path:"dist/check/message-com.png"});
  assert.equal(await run("state.tx"), 0);
  await click("navsettings");
  // Delay completion of the last transaction independently of reader shutdown.
  await run(() => {
    const gate = new Promise((resolve) => {
      window.releaseWrite = resolve;
    });
    liveRun.lastCommit = Promise.all([liveRun.lastCommit, gate]);
  });
  await click("stop");
  await wait('!state.connected && $("stop").disabled');
  assert.equal(await run("state.mode"), "serial");
  await run("releaseWrite()");
  await wait('state.mode==="idle"');
  const id = await run("liveRun.name");
  const evidence = () =>
    run(`(async()=>{
  const rec=await restore("${id}");
  return [hexOf(rec.raw()),rec.index,rec.originalLines,rec.rows.map(x=>[x.wall,x.v.Tin,x.brCounts])];
 })()`);
  const expected = await evidence();
  assert.equal(expected[2][8], "BAD,未知");
  assert.equal(expected[0].endsWith("24 54 65 6d 70 2c 35"), true);
  const imported = await run(`(async()=>{
 const a=liveRun;
 const key=await indexedImport([new File([a.raw()],"rx.bin"),new File([archive(a,"index")],"index.csv"),new File([JSON.stringify(a.config)],"settings.json")]);
 const rec=await restore(key);
 return [hexOf(rec.raw()),rec.index,rec.originalLines,rec.rows.map(x=>[x.wall,x.v.Tin,x.brCounts])];
 })()`);
  assert.deepEqual(imported, expected);
  const roundTrip = await run(async () => {
    const files = balloonFiles(liveRun);
    const key = await indexedImport(
      Object.entries(files).map(
        ([name, bytes]) => new File([bytes], name.split("/").at(-1)),
      ),
    );
    const rec = await restore(key);
    const parts = Object.keys(files)
      .filter((k) => k.startsWith("Log/BR_"))
      .sort();
    return [
      hexOf(rec.raw()),
      rec.index,
      rec.originalLines,
      hexOf(join(...parts.map((k) => files[k]))),
      parts.length,
    ];
  });
  assert.deepEqual(roundTrip, [...expected.slice(0, 3), expected[0], 2]);
  await p.reload();
  await wait("init");
  assert.deepEqual(await evidence(), expected);
  assert.equal(await run('$("serialFormat").value'), "text");
  console.log(
    "Unit J, split CRLF, NA, GGA/RMC, disconnect, RX, indexed replay, IndexedDB OK",
  );
  const results = await run(() => {
    const a = create("legacy", {
      config: {
        ...config,
        brLive: true,
        br: {
          counter: "; test\n$ABC,\n!SPACE,\n$A,\n",
          monitor:
            "$ABC,2,2,-1,V,Test,4,\n$ABC,3,1,0,C,More,3,\nB,2,1,0,,Only,2,",
        },
      },
    });
    const src = enc.encode(
      "$ABC,20,0\r\n$A,2\n$abc,1\nB,7\n$ABC,,2\n$ABC,1\n中文\n",
    );
    for (const byte of src) ingest(a, Uint8Array.of(byte), 10, true);
    const h = compileBR({ counter: "A,\nAB,", monitor: "AB,2,1,0,C,T,3," });
    return [
      a.rows[0].v["monitor.0"],
      a.rows[0].v["monitor.1"],
      a.v["monitor.2"],
      a.rows[4].v["monitor.0"],
      a.v["monitor.1"],
      a.brCounts,
      a.stats.unknown,
      a.originalLines.at(-1),
      h.headers.length,
      hexOf(a.raw()) === hexOf(src),
    ];
  });
  assert.deepEqual(results, [
    39,
    0,
    7,
    null,
    null,
    [3, 0, 1],
    2,
    "中文",
    1,
    true,
  ]);
  const limits = await run(() => {
    const counter = Array.from(
      { length: 30 },
      (_, i) => "CH" + String(i).padStart(2, "0") + ",",
    ).join("\n");
    const monitor = Array.from(
      { length: 30 },
      (_, i) => "CH00," + (i + 1) + ",1,0,V,Test,2,",
    ).join("\n");
    const a = create("legacy", {
      config: { ...config, brLive: true, br: { counter, monitor } },
    });
    let rejected = 0;
    for (const x of [
      { counter: counter + "\nExtra,", monitor },
      { counter, monitor: monitor + "\nCH00,2,1,0,V,X,2," },
    ]) {
      try {
        compileBR(x);
      } catch {
        rejected++;
      }
    }
    const bytes = enc.encode(
      "x".repeat(8193) + "\nCH00" + ",".repeat(29) + "-2.5\n",
    );
    ingest(a, bytes, 10, true);
    return [
      a.total,
      a.stats.malformed,
      a.v["monitor.29"],
      a.brCounts[0],
      rejected,
      hexOf(bytes) === hexOf(a.raw()),
    ];
  });
  assert.deepEqual(limits, [1, 1, -2.5, 1, 2, true]);
  console.log("30 headers, 30 fields, overlong line recovery and exact RX OK");
  const transitions = await run(() => {
    const session = create("legacy", {
      config: { ...config, brLive: true, partialTimeout: 4.5 },
    });
    const push = (line, time) => ingest(session, enc.encode(line), time, true);
    push("$Temp,12", 1);
    push("3\r\n$Temp,24.50,\r\n", 15);
    push("$Temp,2", 16);
    push("7,\n", 16.25);
    push("$Temp,30,\n", 196);
    const files = balloonFiles(session);
    return [
      session.originalLines,
      session.stats.truncated,
      session.index.map((row) => row[3]),
      session.rows.map((row) => row.v.Tin ?? null),
      Object.keys(files).filter((k) => k.startsWith("Log/BR_")).length,
      dec.decode(files[JSON.parse(files["manifest.json"]).rx]),
    ];
  });
  assert.deepEqual(transitions, [
    ["3", "$Temp,24.50,", "$Temp,27,", "$Temp,30,"],
    1,
    [1, 3, 3, 3, 4],
    [null, 24.5, 27, 30],
    3,
    "$Temp,123\r\n$Temp,24.50,\r\n$Temp,27,\n$Temp,30,\n",
  ]);
  console.log(
    "Partial line timeout, sparse records, 180 s rollover and immutable RX OK",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Prefixes, case, Monitor-only, missing, zero and byte-at-a-time UTF-8 OK",
  );
} finally {
  await b.close();
}
