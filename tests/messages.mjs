import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const browser = await chromium.launch(process.env.CHROME ? {channel:"chrome"} : {});
try {
  const p = await browser.newPage({offline:true,viewport:{width:1160,height:680}});
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  p.setDefaultTimeout(8000);
  await p.goto(pathToFileURL("dist/Satellight/index.html").href);
  await p.waitForFunction("init && v.fix");
  const click = id => p.click("#"+id);
  const feed = () => p.textContent("#messageFeed");
  await click("navmessages");
  await p.evaluate(async () => {
    state.paused = true;
    for (let i=0;i<20;i++) tick();
    await poll();
  });
  const intro = "National Cheng Kung University\nBalloonReceiver Software Version: 1.03.03";
  assert.equal(await feed(),intro);
  await click("holdMessages");
  await p.evaluate(async () => {
    state.scene="crc"; tick();
    state.scene="normal"; tick();
    await poll();
  });
  assert.equal(await feed(),intro);
  await click("holdMessages");
  assert.match(await feed(),/CRC 錯誤/);
  const bytes = await p.evaluate("hexOf(liveRun.raw())");
  for (const mode of ["system","raw","packet"]) {
    await click(mode+"Messages");
    const text = await feed();
    if(mode==="raw") assert.match(text,/\$GPGGA,/);
    if(mode==="packet") assert.match(text,/ID 1/);
    if(mode==="system") assert.doesNotMatch(text,/\$GPGGA|ID 1/);
    await p.evaluate(() => Promise.all(document.getElementById("messageModes").getAnimations({subtree:true}).map(a => a.finished)));
    await p.screenshot({path:"dist/check/message-"+mode+".png"});
    await click("clearMessages");
    assert.equal(await feed(),"等待訊息…");
    await click(mode==="system" ? "rawMessages" : "systemMessages");
    assert.notEqual(await feed(),"等待訊息…");
    await click(mode+"Messages");
    assert.equal(await feed(),"等待訊息…");
    await click("restoreMessages");
    assert.equal(await feed(),text);
  }
  assert.equal(await p.evaluate("hexOf(liveRun.raw())"),bytes);
  await click("systemMessages");
  await p.evaluate(async()=>{session=liveRun.name; end=1; await poll()});
  await p.waitForFunction("r.id===1");
  assert.equal(await feed(),intro);
  for(const width of [390,768,1366]) {
    await p.setViewportSize({width,height:768});
    for(const mode of ["raw","packet","system"]) {
      await click(mode+"Messages");
      const fits = await p.evaluate(`document.body.scrollWidth<=innerWidth &&
        $("messageFeed").getBoundingClientRect().bottom<=innerHeight &&
        $("messageFeed").clientHeight>100`);assert.ok(fits);
    }
  }
  await p.evaluate(async()=>{session=""; end=0; await poll()});
  await click("clearMessages");
  await p.evaluate(async()=>{state.scene="storage"; tick(); await poll()});
  await p.waitForFunction('$("messageFeed").textContent.includes("模擬儲存異常")');
  assert.doesNotMatch(await feed(),/CRC 錯誤/);
  await click("restoreMessages");
  assert.match(await feed(),/CRC 錯誤.*模擬儲存異常/s);
  assert.deepEqual(errors,[]);
  console.log("Message startup, CRC, pause, per-mode clear/restore, RX, rewind and three widths OK");
} finally { await browser.close() }
