// ZIP store method, no CDN or service dependency.
function zip(files) {
  const chunks = [],
    directory = [];
  let offset = 0;
  function le(n, w = 4) {
    return Uint8Array.from({ length: w }, (_, i) => n >>> (8 * i));
  }
  const u = (n) => le(n, 2);
  for (const [name, content] of Object.entries(files)) {
    const file = enc.encode(name),
      b = typeof content === "string" ? enc.encode(content) : content;
    let crc = -1;
    for (const x of b) {
      crc ^= x;
      for (let i = 0; i < 8; i++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const meta = join(
      u(20),
      u(2048),
      u(0),
      u(0),
      u(33),
      le(~crc),
      le(b.length),
      le(b.length),
      u(file.length),
      u(0),
    );
    const h = join(le(0x04034b50), meta, file);
    chunks.push(h, b);
    directory.push(
      join(
        le(0x02014b50),
        u(20),
        meta,
        u(0),
        u(0),
        u(0),
        le(0),
        le(offset),
        file,
      ),
    );
    offset += h.length + b.length;
  }
  const dir = join(...directory),
    n = u(directory.length);
  return new Blob(
    [
      ...chunks,
      dir,
      join(le(0x06054b50), le(0), n, n, le(dir.length), le(offset), u(0)),
    ],
    { type: "application/zip" },
  );
}
function balloonSettings(rec, interval, temp) {
  const simulated = rec.mode === "sim",
    settings = {
      simulated,
      interval,
      temp,
      calibration: simulated
        ? Array(7).fill([0.0025, 0])
        : rec.config.calibration,
    };
  return settings;
}
function balloonFiles(rec, interval, temp) {
  if (rec.mode === "legacy") return nativeTextFiles(rec);
  const settings = balloonSettings(rec, interval, temp), simulated = settings.simulated;
  const d = call(
    8,
    join(enc.encode(JSON.stringify(settings) + "\n"), rec.raw()),
  );
  if (d.error) throw Error(d.error);
  const stamp = new Date(rec.start + 28800000)
    .toISOString()
    .slice(0, 19)
    .replace("T", "_")
    .replace(/[:-]/g, "");
  const rx = "Log/SerialPortRx" + stamp + "00.log";
  const bytes = d.octets?.length ? Uint8Array.from(d.octets) : null;
  const files = { [rx]: bytes ?? d.raw, "timeline.csv": d.timeline };
  d.parts.forEach(
    (part, i) =>
      (files["Log/BR_" + stamp + String(i).padStart(3, "0") + ".log"] = bytes ? bytes.slice(d.part_ends[i-1] || 0,d.part_ends[i]) : part),
  );
  if (d.gps) files["Log/GPGGA_" + stamp + ".log"] = d.gps;
  files["manifest.json"] = JSON.stringify(
    {
      ...settings,
      source: rec.name,
      derived: true,
      rx,
      start_local: stamp,
      timezone: "UTC+08:00",
      interval_s: interval,
      temperature: ["Tin", "Tout", "Tsink"][temp - 18],
      power_order: powerNames,
      counts: { Temp: d.counts[0], ADC: d.counts[1], GPGGA: d.counts[2] },
      custom: d.custom,
      pending: d.pending,
      invalid: d.invalid,
      skipped: d.skipped,
      errors: d.errors,
      segments: d.parts.length,
      encoding: bytes ? "raw bytes" : d.custom ? "UTF-8, original line endings" : "ASCII CRLF",
      verified_with_windows_exe: false,
    },
    null,
    2,
  );
  files["README.txt"] =
    (simulated ? "模擬紀錄" : "任務衍生檔") +
    "。固定任務欄位每批只取末筆，每個區間取最後一筆。自訂訊息依原採樣順序逐筆還原，未同步或無效者不補值。manifest.json 的 custom、pending、invalid 分別記錄還原、待同步與無效計數。保留原始 BIN。用 BalloonReceiver 的 Data From File 選取 SerialPortRx 檔。BR 分段是同一份資料，GPGGA 分檔已補零且保留舊校驗碼，不能當 NMEA 來源。";
  return files;
}
function timeline(rec) {
  const rows = call(6, rec.raw()),
    origins = new Map();
  for (const [id, t] of rows) if (!origins.has(id)) origins.set(id, t);
  const relative = (id, t) => (t - origins.get(id)) | 0;
  const names = ["", "gps", "msl_cm", "pressure_pa", "accel_raw", "gyro_raw"];
  const full = rows.map(([id, t, k, s, q, via, seq, v]) => [
    id,
    relative(id, t),
    names[k] || "signal_" + k,
    s,
    t,
    q,
    via,
    seq,
    ...v,
    ...Array(7 - v.length).fill(""),
  ]);
  full.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return csv([
    [
      "flight",
      "relative_ms",
      "channel",
      "source",
      "ms",
      "flags",
      "via",
      "wire_seq",
      "v1",
      "v2",
      "v3",
      "v4",
      "v5",
      "v6",
      "v7",
    ],
    ...full,
  ]);
}
function outline(rec) {
  const a = [
    [
      "flight",
      "trigger_ms",
      "event",
      "offset_s",
      "channel",
      "source",
      "valid_samples",
      "min_x",
      "max_x",
      "min_y",
      "max_y",
      "min_z",
      "max_z",
    ],
  ];
  const events = new Map();
  for (const [id, , t, k, q, h] of rec.frames)
    if (k === 239 && q === 1 && h.length === 10) {
      const b = unhex(h),
        ms = new DataView(b.buffer).getUint32(1, true);
      if (b[0] >= 1 && b[0] <= 3 && ((t - ms) | 0) >= 0)
        events.set([id, ms, b[0]].join(), [id, ms, b[0]]);
    }
  if (!events.size) return csv(a);
  const rows = call(6, rec.raw());
  for (const [id, ms, type] of events.values())
    for (const k of [4, 5]) {
      const groups = new Map();
      for (const [fid, t, ch, src, q, , , v] of rows) {
        const offset = Math.floor(((t - ms) | 0) / 1000);
        if (fid !== id || ch !== k || offset < -5 || offset >= 15) continue;
        if (!groups.has(src))
          groups.set(
            src,
            Array.from({ length: 20 }, () => []),
          );
        if ((q & 7) === 1) groups.get(src)[offset + 5].push(v);
      }
      if (!groups.size)
        groups.set(
          "",
          Array.from({ length: 20 }, () => []),
        );
      for (const [source, bins] of groups)
        bins.forEach((b, i) =>
          a.push([
            id,
            ms,
            ["", "Burst", "Chute", "Impact"][type],
            i - 5,
            k === 4 ? "accel" : "gyro",
            source,
            b.length,
            ...[0, 1, 2].flatMap((j) =>
              b.length
                ? b.reduce(
                    ([l, h], v) => [Math.min(v[j], l), Math.max(v[j], h)],
                    [Infinity, -Infinity],
                  )
                : ["", ""],
            ),
          ]),
        );
    }
  return csv(a);
}
const csv = (rows) =>
  rows
    .map((r) =>
      r
        .map((x) => {
          let s = String(x ?? "");
          if (typeof x === "string" && /^[=+@-]/.test(s)) s = "'" + s;
          return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
        })
        .join(","),
    )
    .join("\r\n") + "\r\n";
function archive(rec, kind) {
  const a = rec.rows;
  switch (kind) {
    case "raw":
      return rec.raw();
    case "reconstructed":
      return call(5, rec.raw(), 0, true);
    case "timeline":
      return timeline(rec);
    case "outline":
      return outline(rec);
    case "frames":
      return csv([
        ["flight", "seq", "ms", "kind", "flags", "payload"],
        ...rec.frames.map((f) => f.slice(0, 6)),
      ]);
    case "sensors":
      return csv([
        [
          "flight",
          "seq",
          "ms",
          "channel",
          "source",
          "flags",
          "v1",
          "v2",
          "v3",
          "v4",
          "v5",
          "v6",
          "v7",
        ],
        ...rec.frames
          .filter((f) => f[3] === 228)
          .flatMap((f) =>
            (f[6] || []).map(([ms, k, s, v]) => [
              f[0],
              f[1],
              ms,
              k,
              s,
              f[4],
              ...v,
              ...Array(7 - v.length).fill(""),
            ]),
          ),
      ]);
    case "gps":
      return csv([
        ["unix", "utc", "lat", "lon", "msl", "fix", "satellites", "hdop"],
        ...a
          .filter((r) => r.updated ? r.updated.includes("fix") : r.ts.fix === r.t)
          .map(({ v, wall }) => [
            wall,
            v.utc ?? v.utc_time,
            v.fix ? v.latitude : null,
            v.fix ? v.longitude : null,
            v.fix ? v.altitude_msl_m : null,
            v.fix,
            v.satellites,
            v.hdop,
          ]),
      ]);
    case "index":
      return csv([["unix", "offset", "length", "segment"], ...rec.index]);
    case "error":
      return csv([["time", "category", "detail"], ...rec.logs]);
    case "tx":
      return csv([["time", "type", "data"], ...rec.sent]);
    case "data":
      return csv([
        ["unix", "channel", "value", "received"],
        ...a.flatMap((r) =>
          Object.keys(r.v)
            .filter((k) => r.updated ? r.updated.includes(k) : r.ts[k] === r.t)
            .map((k) => [r.wall, k, r.v[k], r.ts[k]]),
        ),
      ]);
    default:
      throw Error("未知格式");
  }
}
function segmented(rec) {
  const files = {
      "index.csv": archive(rec, "index"),
      "settings.json": JSON.stringify(rec.config, null, 2),
      "tx.csv": archive(rec, "tx"),
    },
    raw = rec.raw();
  let start = 0;
  for (let i = 0; i < rec.index.length; i++) {
    const [, , n, part] = rec.index[i];
    if (part !== rec.index[i + 1]?.[3]) {
      const end = rec.index[i][1] + n;
      files["rx-" + String(part).padStart(4, "0") + ".bin"] = raw.slice(
        start,
        end,
      );
      start = end;
    }
  }
  return zip(files);
}

// Raw transport bytes never pass through a text decoder or a numeric formatter.
function nativeTextFiles(rec) {
  const stamp = new Date(rec.start + 28800000).toISOString().slice(0,19)
    .replace("T","_").replace(/[:-]/g,"");
  const raw = rec.raw(), rx = "Log/SerialPortRx"+stamp+"00.log";
  const files = {
    [rx]:raw,
    "index.csv":archive(rec,"index"),
    "settings.json":JSON.stringify(rec.config,null,2),
  };
  for (const key of ["counter","monitor"])
    files["Monitor/br_"+key+".cfg"] = rec.config.br[key].trimEnd().replace(/\r?\n/g,"\r\n")+"\r\n\r\n";
  let begin=0, segments=0;
  const boundaries=[];
  for (let i=0;i<rec.index.length;i++) {
    const [,offset,n,part]=rec.index[i];
    if (rec.index[i+1]?.[3]>part+1) boundaries.push(offset+n);
    if (rec.index[i+1]?.[3]!==part) {
      files["Log/BR_"+stamp+String(segments++).padStart(3,"0")+".log"]=raw.subarray(begin,offset+n);
      begin=offset+n;
    }
  }
  const gps=[];
  let boundary=0;
  for (let start=0;start<raw.length;) {
    const lf=raw.indexOf(10,start);
    if (boundary<boundaries.length && (lf<0 || lf>=boundaries[boundary])) { start=boundaries[boundary++];continue; }
    if (lf<0) break;
    if (raw[start]===36 && dec.decode(raw.subarray(start,start+6))==="$GPGGA") {
      gps.push(dec.decode(raw.subarray(start,lf+1)).replace(/,(?=,)/g,",0"));
    }
    start=lf+1;
  }
  if (gps.length) files["Log/GPGGA_"+stamp+".log"]=gps.join("");
  files["manifest.json"]=JSON.stringify({
    source:rec.name,rx,segments,bytes:raw.length,derived:false,
    time_basis:rec.config.brLive?"receive":"reconstructed",
    gps:"Compatibility only. Empty fields filled; original checksum retained."
  },null,2);
  return files;
}
