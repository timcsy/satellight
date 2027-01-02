const ready = (async () => {
  try {
    db = await openArchive("Satellight-v17");
    const estimate = await navigator.storage?.estimate();
    state.free = (estimate?.quota || 0) - (estimate?.usage || 0);
  } catch {
    state.error = "資料庫不可用，本次僅存於記憶體，請下載原始檔";
  }
  liveRun = create("sim");
  state.mode = "sim";
  tick();
  let last = performance.now();
  setInterval(() => {
    if (
      !state.paused &&
      state.mode === "sim" &&
      performance.now() - last >= 1000 / state.speed
    ) {
      last = performance.now();
      tick();
    }
  }, 50);
})();
async function api(path, q) {
  await ready;
  const url = new URL(path, "https://local.invalid/"),
    param = url.searchParams;
  if (url.pathname === "/info") {
    const ports = await authorizedPorts();
    return {
      maps: mapCatalog,
      ports: Object.fromEntries(ports.map(({id,label})=>[id,label])),
      sessions: [...new Set([...cache.keys(), ...(db ? await db.list() : [])])]
        .sort()
        .reverse(),
    };
  }
  if (url.pathname === "/control") {
    if (q.config) {
      const c = q.config;
      if (
        ![c.baud, c.limit, c.seconds].every(
          (n) => Number.isInteger(n) && n > 0 && n <= 1e8,
        ) ||
        c.fields.some(
          (f) =>
            ![f.kind, f.sensor, f.offset, f.width, f.space, f.precision].every(
              Number.isInteger,
            ) ||
            f.kind < 0 ||
            f.kind > 255 ||
            f.offset < 0 ||
            f.offset > 1023 ||
            f.version !== 1 ||
            f.width < 1 ||
            f.width > 4 ||
            f.space < 0 ||
            f.space > 80 ||
            f.precision < 0 ||
            f.precision > 8 ||
            f.sensor < -1 ||
            f.sensor > 255,
        ) ||
        c.points.some(
          ([, lat, lon]) => Math.abs(lat) > 90 || Math.abs(lon) > 180,
        )
      )
        throw Error("請檢查設定範圍");
      config = structuredClone(c);
      try {
        localStorage.setItem("satellight-settings", JSON.stringify(config));
      } catch {}
      for (const key of ["fields", "points", "counters"])
        liveRun.config[key] = structuredClone(c[key]);
      liveRun.ts = Object.fromEntries(
        Object.entries(liveRun.ts).filter(([k]) => !k.startsWith("custom.")),
      );
    }
    if (q.mode) await start(q.mode, q.device);
    if (q.recover) await start(liveRun.config.brLive ? "serial" : liveRun.mode);
    for (const key of ["scene", "speed", "paused"])
      if (Object.hasOwn(q, key)) state[key] = q[key];
    if (q.step) {
      state.paused = true;
      tick();
    }
    if (q.commands) {
      if (state.mode !== "sim") throw Error("指令只限模擬");
      const next = { ...state.commands };
      for (const cmd of q.commands) {
        if (
          ![
            "NOP",
            "TIMESET",
            "TLM_FLUSH",
            "SAFE",
            "28V_ON",
            "28V_OFF",
            "PPS_START",
            "PPS_STOP",
          ].includes(cmd)
        )
          throw Error("未知指令 " + cmd);
        if (cmd === "SAFE")
          Object.assign(next, { SAFE: true, PPS: false, "28V": false });
        if (cmd.includes("_") && !cmd.startsWith("TLM")) {
          const [key, op] = cmd.split("_"),
            on = ["ON", "START"].includes(op);
          if (next[key] === on) throw Error("重複指令 " + cmd);
          next[key] = on;
        }
      }
      state.commands = next;
      for (const cmd of q.commands) {
        state.tx++;
        liveRun.sent.push([now(), "SIM", cmd]);
        log(liveRun, "模擬發送", "SIM ONLY " + cmd);
      }
      saveRecord(liveRun);
    }
    return {};
  }
  const rec = param.get("session")
    ? await restore(param.get("session"))
    : liveRun;
  const count = rec.rows.length,
    stop = Math.min(count, +param.get("end") || count);
  const entries = rec.rows.slice(Math.max(0, stop - 1500), stop);
  if (
    rec === liveRun &&
    state.mode === "serial" &&
    entries.length &&
    !param.get("session")
  ) {
    const last = entries.at(-1);
    entries[entries.length - 1] = {
      ...last,
      t: now(),
      rx_age: now() - last.rx,
    };
  }
  return {
    session: rec.name,
    config: rec.config,
    status: {
      ...state,
      cfg: config,
      count: liveRun.rows.length,
      segments: liveRun.part,
      last_rx: liveRun.rx,
      quality: liveRun.stats,
    },
    rows: entries,
    logs: rec.logs.slice(0, 200),
    count,
    trail: rec.trail.filter((x) => x[0] <= stop),
    deltas: rec.rows
      .slice(stop, stop + 120)
      .map((r, i) => Math.max(0.01, r.t - rec.rows[i + stop - 1]?.t || 1)),
  };
}
async function endpoint(path, options = {}) {
  try {
    const url = new URL(path, "https://local.invalid/"),
      p = url.searchParams;
    if (["/binary", "/legacy"].includes(url.pathname)) {
      if (options.body.size > 64 * 1024 * 1024) throw Error("單檔上限 64 MiB");
      const bytes = new Uint8Array(await options.body.arrayBuffer());
      if (!bytes.length) throw Error("空白紀錄");
      const rec = create(url.pathname.slice(1));
      if (rec.mode==="legacy") rec.config.requireLF = !$("allowTail").checked;
      ingest(rec, bytes, rec.start / 1000, true);
      if (!rec.rows.length) {
        cache.delete(rec.name);
        throw Error("沒有可識別的資料");
      }
      saveRecord(rec, bytes);
      return reply({ name: rec.name });
    }
    const rec = await restore(p.get("session"));
    if (url.pathname === "/balloonreceiver")
      return new Response(
        zip(balloonFiles(rec, +p.get("interval"), +p.get("temp"))),
      );
    return new Response(archive(rec, p.get("kind")));
  } catch (e) {
    return reply({ error: e.message }, 400);
  }
}
document.getElementById("fileActions").onclick = async (e) => {
  const a = e.target.closest("a");
  if (!a) return;
  e.preventDefault();
  const u = new URL(a.getAttribute("href"), "https://local.invalid"),
    key = u.searchParams.get("session"),
    kind = u.searchParams.get("kind") || u.pathname.slice(1);
  const rec = await restore(key);
  sendFile(
    key +
      "-" +
      kind +
      (kind==="raw" && rec.mode==="legacy" ? ".txt" : ["raw", "reconstructed"].includes(kind) ? ".bin" : ".csv"),
    archive(rec, kind),
  );
};
document.getElementById("segments").onclick = async () => {
  const r = await restore(data.session);
  sendFile(r.name + ".zip", segmented(r));
};
document.getElementById("removeRun").onclick = async () => {
  const key = document.getElementById("sessions").value;
  if (!key || key === liveRun.name) return toast("請先切換到其他任務");
  if (confirm("移除本機紀錄 " + key + "？請先保存原始檔。")) {
    if (db) await db.remove(key);
    cache.delete(key);
    live();
    await refresh();
    poll();
  }
};

// Import a previous station capture without opening its SQLite database. A
// separate Wasm instance prevents archived inventories from generating ACKs.
async function indexedImport(files) {
  const entry = (name) => files.find((f) => f.name === name);
  const index = entry("index.csv");
  if (!index) throw Error("缺少 index.csv");
  let input = entry("rx.bin") || files.find(f => /^SerialPortRx.*\.log$/i.test(f.name));
  if (!input) {
    const parts = files
      .filter((f) => /^(br|rx)-\d+\.bin$/.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!parts.length) throw Error("缺少 rx.bin 或接收分段");
    input = new Blob(parts);
  }
  if (input.size > 64 * 1024 * 1024) throw Error("接收檔上限 64 MiB");
  const raw = new Uint8Array(await input.arrayBuffer());
  const [header, ...lines] = (await index.text()).trim().split(/\r?\n/);
  if (header !== "unix,offset,length,segment" || !lines.length)
    throw Error("接收索引格式不符");
  let cursor = 0;
  const rows = lines.map((line) => {
    const a = line.split(",").map(Number);
    const [t, offset, n, part] = a;
    if (
      a.length !== 4 ||
      !Number.isFinite(t) ||
      t < 0 ||
      offset !== cursor ||
      !Number.isSafeInteger(n) ||
      n < 0 ||
      !Number.isSafeInteger(part) ||
      part < 1 ||
      offset + n > raw.length
    )
      throw Error("接收索引與原始檔不符");
    cursor += n;
    return a;
  });
  if (cursor !== raw.length) throw Error("接收檔尾端缺少索引");
  const cfg = structuredClone(config),
    saved = entry("config.json") || entry("settings.json");
  cfg.calibration = Array(7).fill(null);
  if (saved) {
    const settings = JSON.parse(await saved.text());
    if (settings.br) {
      compileBR(settings.br);
      cfg.br = settings.br;
      cfg.brLive = settings.brLive===true;
      if (settings.partialTimeout===4.5) cfg.partialTimeout=4.5;
      cfg.requireLF = settings.requireLF===true;
    }
    const cal = settings.calibration;
    if (
      cal?.length === 7 &&
      Array.isArray(cal) &&
      cal.every(
        (v) =>
          v === null ||
          (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)),
      )
    )
      cfg.calibration = cal;
  }
  const r = create(cfg.br ? "legacy" : "indexed", { config: cfg, start: rows[0][0] * 1000 });
  const isolated = new WebAssembly.Instance(compiled).exports;
  for (const [time, offset, n, part] of rows) {
    const bytes = raw.subarray(offset, offset + n);
    replayChunk(r,bytes,time,isolated,part);
  }
  if (!r.frames.length && !cfg.br) {
    cache.delete(r.name);
    throw Error("沒有有效的 SL v1 封包");
  }
  if (db)
    await db.write(
      r.name,
      { name: r.name, start: r.start, config: cfg, mode: r.mode, count: 1 },
      { raw, rows },
    );
  return r.name;
}
document.getElementById("folder").onchange = async (e) => {
  const a = [...e.target.files];
  e.target.value = "";
  if (!a.length) return;
  try {
    const prefix = a[0].webkitRelativePath.split("/")[0] + "/";
    const key = await indexedImport(
      a.filter((f) => f.webkitRelativePath === prefix + f.name),
    );
    await refresh();
    $("sessions").value = key;
    $("load").click();
  } catch (error) {
    toast(error.message);
  }
};
