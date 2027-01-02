// Keep the source settings with each text recording. Compile in Counter order,
// then register Monitor-only prefixes without creating visible counters.
const courseBR = {
  counter:
    [
      "$GPGGA",
      "!SPACE",
      "$ADC",
      "!SPACE",
      "$Temp",
      "SECEP",
      "$GNGGA",
      "$GPRMC",
      "$GNRMC",
    ].join(",\r\n") + ",\r\n",
  monitor:
    [
      "$Temp,2,1,0,C,Temperature,3,",
      "!SPACE,",
      ...powerNames.map(
        (name, i) => "$ADC," + (i + 2) + ",1,0,V," + name + ",3,",
      ),
      "!SPACE,",
      "SECEP,2,1,0,count,Sequence,3,",
      "SECEP,4,1,0,C,Unit J Temperature,3,",
    ].join("\r\n") + "\r\n",
};
let brSettings = courseBR;
try {
  const saved = JSON.parse(localStorage.getItem("br-settings"));
  if (saved) {
    compileBR(saved);
    brSettings = saved;
  }
} catch {}

function compileBR(settings) {
  const headers = [],
    counters = [],
    fields = [];
  for (const key of ["counter", "monitor"]) {
    const src = settings[key];
    if (typeof src !== "string" || src.length > 24000)
      throw Error(key + " 設定長度錯誤");
    for (const [i, raw] of src.split(/\r\n?|\n/).entries()) {
      const line = raw.trim();
      if (!line || line.startsWith(";")) continue;
      const parts = line.split(",").map((s) => s.trim());
      if (parts.at(-1) === "") parts.pop();
      const [name, col, a, b, unit, title, x] = parts;
      const fail = (reason) => {
        throw Error("br_" + key + ".cfg 第 " + (i + 1) + " 行 · " + reason);
      };
      if (name === "!SPACE") {
        if (key === "monitor") fields.push(null);
        else counters.push(null);
        continue;
      }
      if (!name || name.length > 128 || name.includes("\0")) fail("標頭錯誤");
      let h = headers.find((item) => name.startsWith(item.name));
      if (!h) {
        if (headers.length >= 30) fail("最多 30 個標頭");
        h = { name, fields: [] };
        headers.push(h);
      }
      if (key === "counter") {
        if (parts.length !== 1) fail("每行只填一個標頭");
        if (h.counter == null) {
          h.counter = counters.length;
          counters.push(name);
        }
        continue;
      }
      if (
        parts.length !== 7 ||
        !title ||
        !Number.isInteger(+col) ||
        +col < 1 ||
        +col > 30 ||
        !a ||
        !b ||
        !Number.isFinite(+a) ||
        !Number.isFinite(+b) ||
        !/^[234]$/.test(x)
      )
        fail("需標頭、欄號 1–30、倍率、偏移、單位、標題及版面 2–4");
      if (h.fields.length >= 30) fail("每個標頭最多 30 個欄位");
      const field = {
        key: "monitor." + fields.length,
        col: +col - 1,
        a: +a,
        b: +b,
        unit,
        title,
        x: +x,
      };
      h.fields.push(field);
      fields.push(field);
    }
  }
  if (
    counters.length + fields.length > 1200 ||
    JSON.stringify(settings).length > 48000
  )
    throw Error("設定或排版項目過多");
  return { headers, counters, fields };
}
function brNumber(token) {
  const s = token?.trim();
  return s &&
    /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) &&
    Number.isFinite(+s)
    ? +s
    : null;
}
// Only explicitly defined course layouts supply dashboard units. Arbitrary
// user labels remain visible without guessing coordinates or calibration.
function courseValues(line,context={}) {
  if(line==="UTC,LAT,LON,ALT,FIX" || line==="INTERNAL_C,EXTERNAL_C,DELTA_C") {
    context.csv=line;
    return;
  }
  const f=line.split(","), tag=f[0];
  if (/^\$G[PN](GGA|RMC)$/.test(tag)) {
    try {
      const value=gpsLine(line);
      if(value && !Object.values(value).some(x=>typeof x==="number" && !Number.isFinite(x))) return value;
    } catch {}
    return {fix:0};
  }
  if (tag==="$Temp" || (tag==="SECEP" && f[2]==="TEMP"))
    return {Tin:brNumber(f[tag==="$Temp"?1:3])};
  if (tag==="SECEP") return {sequence:brNumber(f[1])};
  if (tag==="$ADC") return Object.fromEntries(powerNames.map((key,i)=>[key,brNumber(f[i+1])]));
  // Explicit decimal-degree layout with an independent fix field.
  if(context.csv==="INTERNAL_C,EXTERNAL_C,DELTA_C" && f.length===3 &&
     f.every(x=>x==="" || x==="NA" || brNumber(x)!=null))
    return {Tin:brNumber(f[0]),Tout:brNumber(f[1]),deltaC:brNumber(f[2])};
  if ((tag==="$GPS" || (context.csv==="UTC,LAT,LON,ALT,FIX" &&
       /^(?:\d{2}:?\d{2}:?\d{2}|N\/A|NA)?$/.test(tag))) && f.length===5) {
    const [lat,lon,h,fix]=f.slice(1).map(brNumber);
    return Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lon)&&Math.abs(lon)<=180&&
      Number.isInteger(fix)&&fix>=1&&fix<=8 ?
      {latitude:lat,longitude:lon,altitude_msl_m:h,fix:1,fix_quality:fix}:{fix:0};
  }
  const plot=/^([AGM])X:(\S+)\t\1Y:(\S+)\t\1Z:(\S+)$/.exec(line);
  if(plot) return Object.fromEntries([..."xyz"].map((axis,i)=>[plot[1].toLowerCase()+axis,brNumber(plot[i+2])]));
  const imu=/^(Accel\(g\)|Gyro\(dps\)|Mag\(uT\)) X=(\S+) Y=(\S+) Z=(\S+)$/.exec(line);
  if(imu) {
    const k={"Accel(g)":"a","Gyro(dps)":"g","Mag(uT)":"m"}[imu[1]];
    return Object.fromEntries([..."xyz"].map((axis,i)=>[k+axis,brNumber(imu[i+2])]));
  }
  const adc=/^CH(\d+) raw= *(\d+) Vadc=(\S+)V Vin=([^ V]+)/.exec(line);
  if(adc) return {["ADC"+adc[1]]:brNumber(adc[2]),["Vin"+adc[1]]:brNumber(adc[4])};
  const pair=/^CH0 raw= *(\d+) \| CH1 raw= *(\d+)$/.exec(line);
  if(pair) return {ADC0:+pair[1],ADC1:+pair[2]};
  const temp=/^Temperature: (\S+) C$/.exec(line);
  if(temp) return {Tin:brNumber(temp[1])};
}
function brLine(rec, line, time) {
  const t = rec.config.brLive
    ? time
    : rec.start / 1000 + (rec.total || 0) * 0.25;
  (rec.originalLines ||= []).push(line);
  rec.total = rec.originalLines.length;
  const tokens = line.split(","),
    tag = tokens[0];
  const h = rec.br.headers.find((item) => line.startsWith(item.name));
  const gps = /^\$G[PN](GGA|RMC)$/.test(tag);
  const values = {};
  let kind = 255;
  if (h?.counter != null) rec.brCounts[h.counter]++;
  if (!h) rec.stats.unknown = (rec.stats.unknown || 0) + 1;
  if (!gps && h)
    for (const f of h.fields) {
      const raw = brNumber(tokens[f.col]);
      const value = raw === null ? null : raw * f.a + f.b;
      values[f.key] = Number.isFinite(value) ? value : null;
    }
  if (gps) {
    kind = 32;
    let fix;
    try {
      fix = gpsLine(line);
      if (
        fix &&
        Object.values(fix).some(
          (x) => typeof x === "number" && !Number.isFinite(x),
        )
      )
        fix = null;
    } catch {}
    if (!fix) {
      rec.stats.malformed = (rec.stats.malformed || 0) + 1;
      log(rec, "文字錯誤", "第 " + rec.total + " 行 · GNSS");
    }
    Object.assign(values, fix || { fix: 0 });
  } else if (tag === "$Temp" || (tag === "SECEP" && tokens[2] === "TEMP")) {
    kind = 35;
    values.Tin = brNumber(tokens[tag === "$Temp" ? 1 : 3]);
  } else if (tag === "$ADC") {
    kind = 64;
    powerNames.forEach((key, i) => (values[key] = brNumber(tokens[i + 1])));
  }
  if (!gps) Object.assign(values,courseValues(line,rec));
  if (tag === "SECEP") values.sequence = brNumber(tokens[1]);
  if (
    kind === 35 &&
    values.Tin === null &&
    tokens[tag === "$Temp" ? 1 : 3] !== "NA"
  ) {
    rec.stats.malformed = (rec.stats.malformed || 0) + 1;
    log(rec, "文字錯誤", "第 " + rec.total + " 行 · 溫度缺值或無效");
  }
  measure(rec, t, values);
  rec.types[kind] = (rec.types[kind] || 0) + 1;
  snapshot(rec, t, t, true);
  Object.assign(rec.rows.at(-1), {
    brCounts: rec.brCounts.slice(),
    updated: Object.keys(values),
  });
}
function readBR(rec, bytes, time) {
  // LF completes a record. Decode only after framing so split UTF-8 is safe.
  const live = rec.config.brLive || rec.config.requireLF;
  const pending = (rec.pending ||= []);
  for (let i = 0; i < bytes.length || (!live && i === bytes.length); i++) {
    const byte = bytes[i] ?? 10;
    if (byte === 10) {
      if (pending.at(-1) === 13) pending.pop();
      if (!rec.discard && pending.length)
        brLine(rec, dec.decode(Uint8Array.from(pending)), time);
      pending.length = 0;
      rec.discard = false;
    } else if (!rec.discard) {
      if (pending.length < 8192) pending.push(byte);
      else {
        rec.discard = true;
        log(rec, "文字錯誤", "行長超過 8192 B，原始 RX 已保留");
        rec.stats.malformed = (rec.stats.malformed || 0) + 1;
      }
    }
  }
}

function setupBR() {
  $("brCompare").onchange = renderBR;
  $("serialFormat").value = cfg.serialFormat || "binary";
  $("serialFormat").onchange = () => {
    const text = $("serialFormat").value === "text";
    $("duplex").disabled = text;
    if (text) $("duplex").checked = false;
    $("brHelp").hidden = !text;
  };
  $("serialFormat").onchange();
  const fill = (settings) => {
    $("brCounter").value = settings.counter;
    $("brMonitor").value = settings.monitor;
  };
  const draft = () => ({
    counter: $("brCounter").value,
    monitor: $("brMonitor").value,
  });
  const result = (msg) => ($("brResult").textContent = msg);
  fill(brSettings);
  $("brDefault").onclick = () => {
    fill(courseBR);
    result("課堂預設待套用");
  };
  $("brFiles").onchange = async (e) => {
    try {
      const next = draft();
      for (const file of e.target.files) {
        const key = /^br_(monitor|counter)\.cfg$/i
          .exec(file.name)?.[1]
          ?.toLowerCase();
        if (!key || file.size > 65536)
          throw Error(
            "請選擇 br_counter.cfg 或 br_monitor.cfg，單檔上限 64 KiB",
          );
        const bytes = await file.arrayBuffer();
        try {
          next[key] = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          next[key] = new TextDecoder("big5", { fatal: true }).decode(bytes);
        }
      }
      fill(next);
      compileBR(next);
      result("已載入，請檢查後套用");
    } catch (err) {
      result(err.message);
    } finally {
      e.target.value = "";
    }
  };
  $("brSave").onclick = () => {
    try {
      const next = draft(),
        parsed = compileBR(next);
      localStorage.setItem("br-settings", JSON.stringify(next));
      brSettings = next;
      result(
        "已套用 · " +
          parsed.counters.filter(Boolean).length +
          " 個計數器 · " +
          parsed.fields.filter(Boolean).length +
          " 個欄位" +
          (parsed.fields.some((f) => f && !f.unit)
            ? " · 空單位欄位在原版不顯示，建議填 count"
            : ""),
      );
    } catch (err) {
      result(err.message);
    }
  };
  $("brExport").onclick = () =>
    sendFile(
      "Monitor.zip",
      zip(
        Object.fromEntries(
          Object.entries(brSettings).map(([key, value]) => [
            "br_" + key + ".cfg",
            value.trimEnd().replace(/\r?\n/g, "\r\n") + "\r\n\r\n",
          ]),
        ),
      ),
    );
}
function renderBR() {
  showComparison();
  const br = cache.get(data.session)?.br;
  const contrast = $("brCompare").checked;
  $("brTotals").innerHTML = br
    ? br.counters
        .map((name, i) =>
          name
            ? "<span>" +
              esc(name) +
              " · " +
              (r.brCounts?.[i] || (contrast ? "" : 0)) +
              "</span>"
            : "<i></i>",
        )
        .join("") +
      "<span>未知 · " +
      (r.stats?.unknown || 0) +
      "</span>"
    : "請連線原生文字 COM 或匯入文字檔";
  $("brValues").innerHTML = br
    ? br.fields
        .map((f) => {
          if (!f) return "<i></i>";
          const old = Number.isFinite(v[f.key]) && stale(f.key);
          const ref = comparison?.values.get(f);
          const hint = !contrast ? "" : !f.unit ? " · 原版略過" :
            ref?.note ? " · 原版 " + num(ref.value,4) : "";
          return tile(
            f.title + (old ? " · 過期" : "") + hint,
            num(v[f.key], 4),
            f.unit,
            old,
          ).replace(
            'class="tile"',
            'class="tile" style="grid-column:span ' + f.x + '"',
          );
        })
        .join("")
    : "";
}

// Separate presentation state: never feed compatibility substitutions to measure().
let comparison;
function brDisplay(rec, stop) {
  if (comparison?.rec !== rec || stop < comparison.cursor)
    comparison = { rec, cursor: 0, values: new Map() };
  const view = comparison;
  while (view.cursor < stop) {
    const line = rec.originalLines[view.cursor++];
    const header = rec.br.headers.find((x) => line.startsWith(x.name));
    if (!header) continue;
    if (line.startsWith("$GPGGA")) {
      const body = line.split("*")[0];
      try {
        view.gps = gpsLine(body);
        view.unverified = !gpsLine(line) || !line.includes("*");
      } catch {
        view.gps = null;
      }
      continue;
    }
    const tokens = line.split(",");
    for (const f of header.fields) {
      if (!f.unit) continue;
      if (f.col >= tokens.length) {
        const old = view.values.get(f);
        if (old) old.note = "沿用前值";
        continue;
      }
      const raw = brNumber(tokens[f.col]);
      view.values.set(f, {
        value: (raw ?? 0) * f.a + f.b,
        note: raw == null ? "原版補零" : "",
      });
    }
  }
  return rec.br.fields.filter(Boolean).map((f) => {
    const record = view.values.get(f);
    return [
      f.title,
      record ? num(record.value, 4) + " " + f.unit : "",
      !f.unit ? "空單位，原版不顯示" : record?.note || "",
    ];
  });
}
function showComparison() {
  const rec = cache.get(data.session);
  const on = !!rec?.br && $("brCompare").checked;
  $("brComparison").hidden = !on;
  if (on) {
    $("brTable").innerHTML = table(
      ["欄位", "原版顯示", "差異"],
      brDisplay(rec, r.total || 0),
    );
    const gps = comparison.gps;
    $("brGps").textContent = gps?.fix
      ? "GPGGA · " +
        gps.utc_time +
        " UTC · " +
        num(gps.altitude_msl_m, 1) +
        " m" +
        (comparison.unverified ? " · 校驗未通過或缺少校驗碼，僅供對照" : "")
      : "";
  } else comparison = undefined;
}
