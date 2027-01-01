function laboratory(c) {
  const trace = [],
    pairs = [],
    rx = [],
    tx = [],
    up = c.task === "chat" && c.direction === "up";
  const line = (s) => enc.encode(s + "\r\n"),
    send = (s, k, p, i, q = 1) =>
      pairs.push([
        line(s),
        k ? call(9, Uint8Array.of(k, q, ...p), i, true) : null,
      ]);
  if (c.practice && c.task === "gps") {
    const ports = [c.port1.trim(), c.port2.trim()];
    if (
      !ports.every((x) => ["", "RF_UART", "Serial"].includes(x)) ||
      (ports[0] && ports[0] === ports[1])
    )
      throw Error("請分開 RF_UART、Serial 或留空");
    c.forward = ports.includes("RF_UART");
    c.echo = ports.includes("Serial");
  }
  if (c.task === "chat") {
    if (
      !/^[ -~]{1,64}$/.test(c.message) ||
      (c.practice &&
        ![c.command, c.reply].every((x) => /^[ -~]{1,16}$/.test(x)))
    )
      throw Error("請輸入可列印 ASCII 字元");
    send(c.message, 224, enc.encode(c.message), 1);
  } else
    for (let i = 0; i < 10; i++) {
      const n = i + 1;
      if (c.task === "gps") {
        let latest;
        for (let j = 0; j < 2; j++) {
          const t = 2 * i + j,
            coord = (x, w) => {
              const a = Math.round(x * 0.06);
              return (
                String(Math.floor(a / 600000)).padStart(w, "0") +
                ((a % 600000) / 10000).toFixed(4).padStart(7, "0")
              );
            };
          const h =
            new Date((1800000000 + i) * 1000)
              .toISOString()
              .slice(11, 19)
              .replaceAll(":", "") + ".00";
          const ll =
              coord(229999000 + t * 250, 2) +
              ",N," +
              coord(1202189000 + t * 320, 3) +
              ",E",
            fix = c.scene === "nofix" ? 0 : 1;
          for (const msg of [
            nmeaBody(
              "GPGGA," +
                h +
                "," +
                ll +
                "," +
                fix +
                ",12,0.9," +
                (15 + t) +
                ".0,M,,M,,",
            ),
            nmeaBody(
              "GPRMC," +
                h +
                "," +
                (fix ? "A" : "V") +
                "," +
                ll +
                ",0.0,0.0,150127,,,A",
            ),
          ]) {
            const ok = msg.slice(3, 6) === c.target;
            trace.push([1000 * i, msg, ok ? "候選" : "其他句型"]);
            if (ok) latest = msg;
          }
        }
        trace.push(
          [i * 1000, latest.slice(0, -1) + "Z", "校驗失敗或未收齊"],
          [i * 1000, "$GPGGA,0800", "校驗失敗或未收齊"],
        );
        if (c.target === "RMC" && c.tx === "bin")
          throw Error("RMC 沒有高度，請改用 GGA");
        const a = gpsLine(latest),
          p = new Uint8Array(20),
          d = new DataView(p.buffer);
        const ll = latest.split(",");
        const deg = (x) => Math.floor(x / 100) + (x % 100) / 60;
        [
          1800000000 + i,
          Math.round(deg(+ll[2]) * 1e7),
          Math.round(deg(+ll[4]) * 1e7),
          Math.round(+ll[9] * 100),
        ].forEach((x, j) => d.setInt32(j * 4, x, true));
        p.set([a.fix, 12, 90, 0], 16);
        send(latest, c.target === "RMC" ? 0 : 32, p, n);
      } else if (c.task === "hello")
        send("SECEP," + n + ",Hello World", 225, enc.encode("Hello World"), n);
      else if (c.task === "adc") {
        const v = [5.02, 7.9 - i * 0.08, 6.1, 1.2, 3.31, 4.98, 3.29];
        if (c.swap) [v[1], v[2]] = [v[2], v[1]];
        send(
          "$ADC," + v.map((x) => x.toFixed(2)).join(","),
          64,
          [
            7,
            ...v.flatMap((x, j) => [
              j,
              0,
              0,
              Math.round(x * 400) & 255,
              Math.round(x * 400) >> 8,
            ]),
          ],
          n,
        );
      } else {
        const raw = +c.raw + i,
          bad = c.invalid && n === 4;
        if (!Number.isInteger(raw) || raw < -32768 || raw > 32767)
          throw Error("溫度超出 int16");
        if (c.task === "monitor" && !/^\$\w{1,20}$/.test(c.tag))
          throw Error("標頭請使用 $ 加英數或底線");
        const val = bad ? "NA" : (raw / 100).toFixed(2);
        send(
          c.task === "temp"
            ? "SECEP," + n + ",TEMP," + val
            : c.tag + c.sep + (c.integer && !bad ? raw : val),
          35,
          [+c.sensor, bad ? 0 : raw & 255, bad ? 0 : raw >> 8],
          n,
          bad ? 4 : 1,
        );
      }
    }
  function interpret(w, reverse) {
    const r = { seq: null, status: "未識別", hit: false };
    const show = (x) => {
      const v = x * Number(c.gain) + Number(c.bias);
      if (!Number.isFinite(v)) throw Error("倍率或偏移錯誤");
      r.value = +v.toFixed(6);
      r.status = "已解析";
    };
    const pos = (a) => {
      r.status = !a ? "NMEA 校驗失敗" : a.fix ? "有效定位" : "無定位";
      if (a?.fix) {
        r.point = [a.latitude, a.longitude];
        r.alt = a.altitude_msl_m;
      }
    };
    if ((reverse ? c.tx : c.rx) === "bin") {
      const f = call(10, w);
      if (!f)
        return {
          ...r,
          status: w[0] === 83 && w[1] === 76 ? "CRC 錯誤" : "無有效 v1 封包",
        };
      const [, seq, , kind, flags, h, batch] = f;
      Object.assign(r, { seq, kind, flags, payload: hexOf(unhex(h)) });
      if (kind !== (reverse ? 224 : +c.kind)) return r;
      r.hit = true;
      if (kind >= 224) r.status = dec.decode(unhex(h));
      else if (kind === 35) {
        const [, , s, [v]] = batch[0];
        r.text = flags === 1 ? "$Temp," + (v / 100).toFixed(2) : "NA";
        if (s !== +c.expect) r.status = "感測器 ID 不符";
        else if (flags !== 1) r.status = "NA";
        else show(v / 100);
      } else if (kind === 64) {
        const volts = batch.map((x) => x[3][0] / 400);
        r.text = "$ADC," + volts.map((x) => x.toFixed(2)).join(",");
        if (volts[c.column - 2] == null) r.status = "欄位超界";
        else show(volts[c.column - 2]);
      } else if (kind === 32) {
        const [, lat, lon, alt, fix] = batch[0][3];
        pos({
          fix,
          latitude: lat / 1e7,
          longitude: lon / 1e7,
          altitude_msl_m: alt / 100,
        });
        if (fix) r.text = dec.decode(pairs[seq - 1][0]).trim();
      }
    } else {
      const s = dec.decode(w);
      if (!/^[ -~]+\r\n$/.test(s)) return { ...r, status: "非完整 ASCII 行" };
      const msg = s.slice(0, -2);
      if (reverse || c.header === "*") return { ...r, hit: true, status: msg };
      const a = msg.split(c.delimiter);
      if (a[0] !== c.header) return r;
      r.hit = true;
      if (["$GPGGA", "$GPRMC"].includes(a[0])) pos(gpsLine(msg));
      else if (a[0] === "SECEP" && /^\d+$/.test(a[1])) {
        r.seq = +a[1];
        if (a[2] === "Hello World") r.status = a[2];
        else if (a[3] === "NA") r.status = "NA";
        else if (a[2] === "TEMP" && /^-?\d+\.\d\d$/.test(a[3])) show(+a[3]);
      } else {
        const x = a[c.column - 1];
        if (x == null) r.status = "欄位超界";
        else if (x === "NA") r.status = x;
        else if (/^-?\d+(\.\d+)?$/.test(x)) show(+x);
        else r.status = "非數值";
      }
    }
    return r;
  }
  pairs.forEach((pair, i) => {
    const ms = (i + 1) * 1000;
    if (["hello", "temp"].includes(c.task) || (c.task === "gps" && c.echo))
      trace.push([ms, "USB", dec.decode(pair[0]).trim()]);
    if (c.task === "gps" && !c.forward) return;
    const w = pair[+((up ? c.rx : c.tx) === "bin")].slice();
    tx.push({ ms, hex: hexOf(w), up });
    const third = i % 3 === 2;
    if (c.listen !== c.channel || (third && c.scene === "loss")) return;
    if (c.scene === "damage" && (i === 0 || i === 3)) w[w.length - 3] ^= 128;
    for (let j = 0; j < (third && c.scene === "duplicate" ? 2 : 1); j++)
      rx.push({
        ms: ms + (third && c.scene === "delay" ? 1600 : 20) + j,
        hex: hexOf(w),
        up,
        ...interpret(w, up),
      });
  });
  rx.sort((a, b) => a.ms - b.ms);
  if (
    up &&
    rx[0]?.hit &&
    (c.ping || c.practice) &&
    rx[0].status === (c.practice ? c.command : "PING")
  ) {
    const word = c.practice ? c.reply : "PONG",
      w =
        c.tx === "bin"
          ? call(9, Uint8Array.of(224, 1, ...enc.encode(word)), 1, true)
          : line(word);
    tx.push({ ms: 1100, hex: hexOf(w), up: false });
    rx.push({ ms: 1120, hex: hexOf(w), up: false, ...interpret(w, false) });
  }
  return {
    tx,
    rx,
    trace,
    unique:
      tx.length &&
      (["hello", "temp"].includes(c.task) ||
        (c.tx === "bin" && c.task !== "chat"))
        ? new Set(rx.map((x) => x.seq).filter((x) => x !== null)).size
        : null,
    sizes: [0, 1].map((i) =>
      pairs[0][i] ? pairs.reduce((a, p) => a + p[i].length, 0) : null,
    ),
  };
}
