const defaults = {
  port: "",
  baud: 9600,
  limit: 512000,
  seconds: 180,
  points: [
    ["成大", 22.9999, 120.2189, 15],
    ["台南", 23.1062, 120.2925, 18],
  ],
  fields: [],
  calibration: Array(7).fill(null),
  counters: [],
};
const types = {
  16: "LIGHT",
  32: "GPS",
  33: "RH",
  34: "PRESSURE",
  35: "TEMP",
  48: "IMU",
  49: "ATTITUDE",
  64: "POWER",
  112: "TEXT",
  126: "HEALTH",
  226: "E2",
  227: "E3",
  228: "SENSOR",
  229: "COPY",
  230: "PARITY",
  231: "REPORT",
  232: "INVENTORY",
  233: "SELECT",
  234: "ARQ",
  235: "BLIND",
  236: "FOUNTAIN",
  237: "SLIDING",
  238: "LAYERED",
  239: "EVENT",
  ...Object.fromEntries(Array.from({length:15}, (_,i)=>[240+i,"Auto Schema"])),
};
let config = structuredClone(defaults);
try {
  config = JSON.parse(localStorage.getItem("satellight-settings")) || config;
} catch {}
const state = {
  mode: "idle",
  connected: false,
  paused: false,
  speed: 1,
  scene: "normal",
  commands: { "28V": false, PPS: false, SAFE: false },
  peak: 0,
  tx: 0,
  types,
  free: 0,
  error: "",
};
const cache = new Map();
let liveRun,
  db,
  port,
  reader,
  writer,
  portJob,
  linkStart,
  feedbackTimer,
  armed = false;
const now = () => Date.now() / 1000;
function log(rec, kind, msg, ahead = 0) {
  const entry = [now(), kind, msg];
  // Preserve the three-column CSV while tracking the event's replay position.
  entry.row = rec.rows.length + ahead;
  rec.logs.unshift(entry);
}
function create(mode, meta = {}) {
  const start = meta.start ?? Date.now(),
    name =
      meta.name ||
      new Date(start).toISOString().replace(/[^0-9]/g, "") +
        "-" +
        crypto.randomUUID().slice(0, 8) +
        "-" +
        mode;
  const rec = {
    name,
    start,
    mode,
    config: structuredClone(meta.config || config),
    chunks: [],
    index: [],
    sent: meta.sent || [],
    logs: [],
    rows: [],
    frames: [],
    trail: [],
    len: 0,
    part: 0,
    stats: {},
    ts: {},
    v: {},
    types: {},
    hex: {},
    seq: new Map(),
    fixes: new Map(),
    raw() {
      const b = new Uint8Array(this.len);
      let pos = 0;
      for (const x of this.chunks) {
        b.set(x, pos);
        pos += x.length;
      }
      return b;
    },
  };
  if (mode==="legacy") {
    rec.config.br ||= structuredClone(meta.name ? courseBR : brSettings);
    rec.br = compileBR(rec.config.br);
    rec.brCounts = rec.br.counters.map(()=>0);
  }
  cache.set(name, rec);
  return rec;
}
function saveRecord(r, bytes) {
  if (!db) return;
  r.lastCommit = db.write(
    r.name,
    {
      name: r.name,
      start: r.start,
      config: r.config,
      mode: r.mode,
      count: r.chunks.length,
      sent: r.sent,
    },
    bytes && { bytes, segment:r.part, time: r.index.at(-1)[0] },
  ).catch((e) => {
    r.saveError = "儲存失敗，請下載接收檔 " + e.message;
    state.error = r.saveError;
    log(r, "儲存失敗", e.message);
    if (r === liveRun) {
      state.mode = "fault";
      stopPort();
    }
  });
}
function append(r, b, time) {
  // Some virtual serial drivers remove the device name but leave the handle
  // readable. Only split an unfinished line; complete sparse samples are valid.
  if (r.config.brLive && r.pending?.length && r.config.partialTimeout &&
      time - r.index.at(-1)[0] >= r.config.partialTimeout) {
    breakText(r, "半行逾時");
  }
  if (r.resetPart) { r.partAt=time; r.resetPart=false; }
  if (
    !r.part ||
    time - r.partAt >= r.config.seconds ||
    r.len - r.partOffset >= r.config.limit
  ) {
    r.part++;
    r.partAt = time;
    r.partOffset = r.len;
  }
  r.chunks.push(b);
  r.index.push([time, r.len, b.length, r.part]);
  r.len += b.length;
}
function snapshot(r, t, wall, received) {
  if (received) r.rx = wall;
  r.rows.push({
    id: r.rows.length + 1,
    t,
    wall,
    rx: r.rx,
    rx_age: wall - r.rx,
    total: r.total || 0,
    stats: { ...r.stats },
    ts: { ...r.ts },
    v: { ...r.v },
    hex: { ...r.hex },
    types: { ...r.types },
    fast_gps_samples: r.fast || 0,
    revision: r.config.fields.length,
  });
}
function measure(r, t, values) {
  for (const [k, x] of Object.entries(values)) {
    r.v[k] = x;
    r.ts[k] = x == null ? null : t;
  }
  if (values.fix && Number.isFinite(values.latitude))
    r.trail.push([r.rows.length + 1, values.latitude, values.longitude]);
}
function sample(r, t, k, s, v) {
  const put = (o) => measure(r, t, o);
  if (k === 1 || k === 32) {
    const [utc, y, x, h, fix, sat, hdop] = v;
    put(
      fix && Math.abs(y) <= 9e8 && Math.abs(x) <= 18e8
        ? {
            utc,
            latitude: y / 1e7,
            longitude: x / 1e7,
            altitude_msl_m: h / 100,
            fix: 1,
            fix_quality: fix,
            satellites: sat,
            hdop: hdop / 100,
          }
        : { fix: 0 },
    );
    return;
  }
  if (k === 35)
    put({ [["Tin", "Tout", "Tsink"][s - 18] || "Temp" + s]: v[0] / 100 });
  else if (k === 33) put({ RH: v[0] / 100 });
  else if (k === 2) put({ independent_msl_m: v[0] / 100 });
  else if (k === 3 || k === 34) put({ Pa: v[0] });
  else if (k === 64) {
    const cal = r.mode === "sim" ? [0.0025, 0] : r.config.calibration[s];
    put({ ["ADC" + s]: v[0] });
    if (cal && powerNames[s]) put({ [powerNames[s]]: v[0] * cal[0] + cal[1] });
  } else if (k === 16) {
    const face = ["", "Top", "Bottom", "A", "B", "C"][s] || String(s);
    put({ [face + "Quality"]: v[4] });
    [..."RGBC"].forEach((c, i) => put({ [face + c]: v[4] & 1 ? v[i] : null }));
  } else if (k === 49) {
    put({ mode: s });
    [..."wxyz"].forEach((c, i) => put({ ["q" + c]: s ? v[i] / 16384 : null }));
  } else if ([48, 4, 5].includes(k))
    v.forEach((x, i) =>
      put({ ["agm"[Math.floor(i / 3) + (k === 5 ? 1 : 0)] + "xyz"[i % 3]]: x }),
    );
  else if (k >= 128) put({ ["signal." + k + "." + s]: v[0] });
}
// Offsets are relative to the whole payload or the selected sensor record.
function monitor(r, t, k, h, q) {
  const fmt = {
    B: "Uint8",
    b: "Int8",
    h: "Int16",
    H: "Uint16",
    i: "Int32",
    I: "Uint32",
    f: "Float32",
  };
  r.config.fields.forEach((x, i) => {
    if (x.kind !== k || x.version !== 1) return;
    let bytes = unhex(h),
      valid = (q & 7) === 1;
    if (x.sensor >= 0) {
      const size = { 16: 12, 48: 24, 64: 5 }[k];
      if (size) {
        let selected;
        for (let j = 1; j + size <= bytes.length; j += size)
          if (bytes[j] === x.sensor) selected = bytes.subarray(j, j + size);
        if (!selected) return;
        bytes = selected;
        if (k === 16 && !(bytes[3] & 1)) valid = false;
      } else if (bytes[0] !== x.sensor) return;
    }
    let result = null;
    if (valid)
      try {
        const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        const v = d["get" + fmt[x.format]](x.offset, true) * x.scale + x.bias;
        if (Number.isFinite(v)) result = v;
      } catch {
        r.stats.malformed = (r.stats.malformed || 0) + 1;
      }
    measure(r, t, { ["custom." + i]: result });
  });
}
function observed(r, t, f) {
  const [id, n, ms, k, q, h, batch] = f;
  r.frames.push(f);
  r.total = (r.total || 0) + 1;
  r.types[k] = (r.types[k] || 0) + 1;
  r.hex[k] = h;
  // Schema announcements, samples and byte records have independent counters.
  if ([32,35,64,226,227,228].includes(k)) r.firstFixed ??= r.total;
  if (f[7]) {
    const [records,waiting,bad]=f[7];
    r.stats.waiting=waiting;
    if (k===112) {
      const stream="text-"+id, prev=r.seq.get(stream);
      const step=(n-prev)>>>0;
      if (prev==null || (step && step<0x80000000)) {
        if(prev!=null && step>1) {
          r.stats.gap=(r.stats.gap||0)+step-1;
          log(r,"原文封包缺口",String(step-1),1);
        }
        r.seq.set(stream,n);
      }
    }
    if (bad) {
      r.stats.malformed=(r.stats.malformed||0)+1;
      log(r,"訊息中斷","格式或分段不完整",1);
    }
    for (const bytes of records) {
      const line=dec.decode(Uint8Array.from(bytes));
      (r.messages ||= []).push([r.total,line]);
      // Never interpret a standalone write fragment as a complete measurement.
      if (line.endsWith("\n")) {
        const context=(r.course ||= new Map());
        if(!context.has(id)) context.set(id,{});
        for(const row of line.split(/\r?\n/)) {
          if(!row) continue;
          const values=courseValues(row,context.get(id));
          if (values) measure(r,t,values);
        }
      }
    }
    if(!r.messages) r.messages=[];
    return;
  }
  if (r.seq.has(id)) {
    const step = (n - r.seq.get(id)) >>> 0;
    if (!step || step >= 2 ** 31) {
      const key = step ? "late" : "duplicate";
      r.stats[key] = (r.stats[key] || 0) + 1;
      return;
    }
    r.stats.gap = (r.stats.gap || 0) + step - 1;
  }
  r.seq.set(id, n);
  if(k===35 && r.mode!=="sim" && h.length===6 && h.startsWith("12") && (q===1||q===4)) {
    const b=unhex(h);
    const c=new DataView(b.buffer,b.byteOffset,b.byteLength).getInt16(1,true)/100;
    (r.unitJ ||= []).push([r.total,"SECEP,"+n+",TEMP,"+(q===4?"NA":c.toFixed(2))]);
  } else if([32,35,64,226,227,228].includes(k)) r.otherFixed=true;
  monitor(r, t, k, h, q);
  if (!types[k]) r.stats.unknown = (r.stats.unknown || 0) + 1;
  if ((q & 7) !== 1) {
    r.stats.invalid = (r.stats.invalid || 0) + 1;
    if(k===35 && h.length===6 && q===4) measure(r,t,{[["Tin","Tout","Tsink"][parseInt(h.slice(0,2),16)-18] || "Temp"]:null});
    if (k === 32 || (k === 228 && h.startsWith("01")))
      measure(r, t, { fix: 0 });
    return;
  }
  if (k >= 230 || (k === 229 && !batch)) return;
  if (batch) {
    for (const [time, ch, src, v] of batch) {
      if (ch === 1 || ch === 32) {
        const prev = r.fixes.get(id);
        if (prev != null && ((time - prev) | 0) <= 0) continue;
        r.fixes.set(id, time);
        if (k === 229) r.fast = (r.fast || 0) + 1;
      }
      sample(r, t, ch, src, v);
    }
  } else if ([16, 32, 33, 34, 35, 48, 49, 64, 226, 227, 228].includes(k))
    r.stats.malformed = (r.stats.malformed || 0) + 1;
}
function ingest(r, b, time, initial = false, isolated) {
  append(r, b, time);
  if (r.mode === "legacy") {
    readBR(r,b,time);
    if (!initial && r===liveRun) saveRecord(r,b);
    return;
  }
  const file = r.mode === "binary",
    sim = r.mode === "sim";
  const { frames, errors } = call(file || sim ? 0 : 1, b, 0, false, isolated);
  ["discarded_bytes", "version", "length", "crc", "truncated"].forEach(
    (key, i) => {
      const old = r.stats[key] || 0;
      r.stats[key] = (sim ? old : 0) + errors[i];
      if (r.stats[key] > old) log(r, key, String(r.stats[key] - old), 1);
    },
  );
  let t = sim ? r.rows.length + 1 : time;
  for (const f of frames) {
    if (file) {
      if (r.prev != null) {
        const dt = (f[2] - r.prev) | 0;
        if (dt >= 250 && dt < 86400000) {
          snapshot(r, t, t, true);
          t += dt / 1000;
          r.prev = f[2];
        }
      } else r.prev = f[2];
    }
    observed(r, t, f);
  }
  if (file && frames.length) snapshot(r, t, t, true);
  else if (!file) snapshot(r, t, time, frames.length);
  if (!initial && r === liveRun) saveRecord(r, b);
}
function replayChunk(r, bytes, time, isolated, segment) {
  if (r.config.brLive && segment > r.part+1) breakText(r);
  ingest(r,bytes,time,true,isolated);
  if (segment) {
    r.part=segment;
    r.index.at(-1)[3]=segment;
  }
}
function breakText(r, reason = "文字中斷") {
  if (r.pending?.length) {
    log(r,reason,"未完成行只保留在 RX");
    r.stats.truncated = (r.stats.truncated || 0) + 1;
  }
  r.pending=[];
  r.discard=false;
  // A skipped segment distinguishes a disconnect from normal file rotation.
  r.part+=2;
  r.partAt=0;
  r.partOffset=r.len;
  r.resetPart=true;
}
async function restore(key) {
  if (cache.has(key)) return cache.get(key);
  const { meta, chunks } = await db.load(key);
  const r = create(meta.mode, meta);
  const isolated = ["serial", "indexed"].includes(meta.mode)
    ? new WebAssembly.Instance(compiled).exports
    : undefined;
  if (meta.mode === "indexed" || chunks[0]?.rows) {
    const [{ raw, rows }] = chunks;
    for (const [time, offset, n, part] of rows) {
      replayChunk(r,raw.subarray(offset, offset+n),time,isolated,part);
    }
  } else
    for (const { bytes, time, segment } of chunks)
      replayChunk(r,bytes,time,isolated,segment);
  for (const [at, kind, msg] of r.sent) r.logs.unshift([at, kind, msg]);
  return r;
}
function tick() {
  const r = liveRun;
  if (r?.mode !== "sim" || state.mode !== "sim") return;
  if (state.scene === "storage") {
    state.mode = "fault";
    state.paused = true;
    state.error = "模擬儲存異常";
    log(r, "儲存", state.error);
    return;
  }
  if (r.rows.length >= 1801) {
    state.paused = true;
    return;
  }
  const i = r.rows.length + 1,
    b = call(7, enc.encode(state.scene), i, true);
  ingest(r, b, r.start / 1000 + i);
}
async function stopPort() {
  clearInterval(feedbackTimer);
  armed = false;
  const old = port;
  port = null;
  if (reader) await reader.cancel().catch(() => {});
  if (portJob) await portJob.catch(() => {});
  if (old) await old.close().catch(() => {});
  // Writes in the same IndexedDB stores commit in order. Wait for the
  // final receive transaction after the reader has stopped producing bytes.
  await liveRun?.lastCommit;
  state.connected = false;
}
async function connect(p) {
  while (port === p && state.mode === "serial") {
    try {
      await p.open({ baudRate: config.baud, dataBits: 8, parity: "none", stopBits: 1, flowControl: "none" });
      if (liveRun.config.brLive && liveRun.len && !liveRun.resetPart) breakText(liveRun);
      log(liveRun, "串口連線", config.baud + " baud");
      state.connected = true;
      state.disconnected = 0;
      state.error = "";
      reader = p.readable.getReader();
      if (armed) writer = p.writable.getWriter();
      while (p === port) {
        const { done, value } = await reader.read();
        if (done) break;
        state.peak = Math.max(state.peak, value.length);
        ingest(liveRun, value, now());
      }
    } catch (e) {
      state.error = e.message;
      log(liveRun, "串口錯誤", e.message);
    } finally {
      if (state.connected)
        log(liveRun, port === p ? "串口中斷" : "停止接收", port === p ? "等待重新連線" : "");
      reader?.releaseLock();
      reader = null;
      writer?.releaseLock();
      writer = null;
      state.connected = false;
      state.disconnected = now();
      await p.close().catch(() => {});
    }
    if (port === p) await new Promise((ok) => setTimeout(ok, 2000));
  }
}
// Never persist browser enumeration order as a COM identity.
const portKeys = new WeakMap();
let nextPortKey = 0;
async function authorizedPorts() {
  const list = await navigator.serial?.getPorts().catch(() => []) || [];
  return list.map(device => {
    if (!portKeys.has(device)) portKeys.set(device, "usb-" + ++nextPortKey);
    const id = portKeys.get(device);
    const info = device.getInfo?.() || {};
    const usb = [info.usbVendorId,info.usbProductId]
      .map(n=>n?.toString(16).padStart(4,"0")).filter(Boolean).join(":");
    return {id, device, label:"已授權裝置 " + id.slice(4) + (usb ? " · USB " + usb : "")};
  });
}
async function choosePort(id) {
  if (!navigator.serial) throw Error("無法使用 Web Serial，請以桌面版 Chrome 或 Edge 開啟離線檔或 HTTPS 網站");
  if (!id) return navigator.serial.requestPort();
  const found = (await authorizedPorts()).find(item => item.id === id);
  if (!found) throw Error("原裝置已移除，請重新掃描或選擇 COM 埠");
  return found.device;
}
async function start(mode, chosen) {
  if (mode === "serial" && !chosen) chosen = await choosePort("");
  const wasRecording = state.mode === "serial";
  await stopPort();
  if (wasRecording && liveRun?.saveError) throw Error(liveRun.saveError);
  Object.assign(state, {
    mode,
    error: "",
    scene: "normal",
    paused: false,
    arq: null,
    peak: 0,
    tx: 0,
    commands: { "28V": false, PPS: false, SAFE: false },
  });
  if (mode === "idle") return;
  const text = mode==="serial" && config.serialFormat==="text";
  liveRun = text ? create("legacy",{config:{...config,brLive:true,partialTimeout:4.5}}) : create(mode);
  if (mode === "sim") {
    tick();
    return;
  }
  port = chosen;
  armed = !text && document.getElementById("duplex").checked;
  call(4);
  linkStart = performance.now();
  portJob = connect(port);
  if (text) return;
  feedbackTimer = setInterval(async () => {
    if (!writer || !armed || state.writing) return;
    const output = writer,
      target = liveRun;
    const [b, [pages, missing, reports, expired]] = call(
      3,
      new Uint8Array(),
      Math.floor(performance.now() - linkStart),
    );
    state.arq = { pages, missing, reports, expired };
    if (!b.length) return;
    state.writing = true;
    try {
      await output.write(Uint8Array.from(b));
      target.sent.push([now(), "E7/E9", hexOf(b)]);
      state.tx++;
      saveRecord(target);
    } catch (e) {
      state.error = e.message;
    } finally {
      state.writing = false;
    }
  }, 500);
}
