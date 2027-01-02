// Analytical view only. The RX recorder, serial feedback and replay cursor
// never receive these derived records.
let textMode = false,
  projection;
const tempKeys = ["Tin", "Tout", "Tsink"];
const textTemp = () => +$("brTemp").value;
const textStep = () => +$("brInterval").value;
const isLegacy = () => data.session?.endsWith("-legacy");

function convertToText(rec, stop) {
  const settings = balloonSettings(rec, textStep(), textTemp());
  const key = JSON.stringify(settings);
  if (
    projection?.rec !== rec ||
    projection.key !== key ||
    stop < projection.cursor
  )
    projection = {
      rec,
      key,
      cursor: 0,
      clock: [null, null, null, 0],
      buckets: [],
    };
  const p = projection;
  if (p.error) return p;
  while (p.cursor < stop) {
    const next = Math.min(stop, p.cursor + 512);
    const frames = rec.frames
      .slice(p.cursor, next)
      .map(([id, n, ms, k, q, , batch]) => [
        id,
        n,
        ms,
        k,
        q,
        [32, 35, 64, 226, 227, 228].includes(k) ? batch : null,
      ]);
    const result = call(
      11,
      enc.encode(JSON.stringify([settings, p.clock, frames])),
    );
    if (result.error) {
      p.error = result.error;
      p.buckets = [];
      break;
    }
    p.clock = result[0];
    for (const [ms, slot, line] of result[1]) {
      let bucket = p.buckets.at(-1);
      if (bucket?.ms !== ms) {
        bucket = { ms, lines: [null, null, null], received: [] };
        p.buckets.push(bucket);
      }
      bucket.lines[slot] = line;
      bucket.received[slot] = next;
      bucket.values = null;
    }
    p.cursor = next;
  }
  return p;
}
function textValues(bucket) {
  if (bucket.values) return bucket.values;
  const [temp, adc, gps] = bucket.lines;
  const values = gps ? gpsLine(gps.trim()) || {} : {};
  if (temp) values[tempKeys[textTemp() - 18]] = +temp.split(",")[1];
  if (adc)
    adc
      .split(",")
      .slice(1)
      .forEach((x, i) => (values[powerNames[i]] = +x));
  return (bucket.values = values);
}

function presentTelemetry() {
  const legacy = isLegacy();
  const active = textMode && !legacy;
  $("binaryView").disabled = !!legacy;
  $("binaryView").setAttribute("aria-pressed", String(!active && !legacy));
  $("textView").setAttribute("aria-pressed", String(!!(active || legacy)));
  $("textView").textContent = legacy ? "原始文字" : "轉換文字";
  $("textOptions").hidden = !active;
  if ($("currentWindow").hidden && active) selectPane("lines");
  $("currentWindow").hidden = !active;
  $("attTab").hidden = !!(active || legacy);
  if ($("attTab").hidden && $("workspace").dataset.pane === "att") selectPane("gps");

  $("attPanel").hidden = !!(active || legacy);
  $("textNotice").hidden = !active;
  if (!active) {
    projection = undefined;
    renderMessages();
    return;
  }
  const rec = cache.get(data.session);
  if (!rec) return;
  const p = convertToText(rec, r.total || 0);
  renderMessages();
  const step = textStep() * 1000;
  const ms = p.clock[3];
  const latest = Math.floor(ms / step) * step;
  const recent = p.buckets.slice(-1500);
  $("textLog").disabled = $("textZip").disabled =
    !!p.error || !p.buckets.length;

  rows = recent.map((bucket) => {
    const values = textValues(bucket);
    const t = bucket.ms / 1000;
    return {
      t,
      v: values,
      ts: Object.fromEntries(Object.keys(values).map((k) => [k, t])),
    };
  });
  // Keep the raw row identity for seeking and diagnostics. Never carry a
  // missing field over from a previous interval or expose a future sample.
  const current = recent.at(-1);
  v = current?.ms === latest ? textValues(current) : {};
  r = {
    ...r,
    bucketMs: latest,
    v,
    ts: Object.fromEntries(Object.keys(v).map((k) => [k, r.t])),
  };
  data.trail = recent.flatMap((bucket) => {
    const point = textValues(bucket);
    return point.fix
      ? [[1 + bucket.ms / step, point.latitude, point.longitude]]
      : [];
  });
  // A break in the time axis must not draw an interpolated measurement.
  for (let i = 1; i < rows.length; i++)
    rows[i].gapBefore = recent[i].ms - recent[i - 1].ms > step;
  const raw = current?.ms === latest ? current.lines.join("") : "";
  $("textLines").textContent = raw || p.error || "此時間窗沒有可轉換的有效讀值";
  $("textOffset").textContent =
    "T+" + latest / 1000 + " 秒起 · " + raw.length + " B";
  $("textNotice").textContent =
    p.error ||
    "文字由二進位轉換，每 " +
      textStep() +
      " 秒各取最後一筆。當前時間窗仍會更新。缺值不補零。鏈路診斷與任務檔案保留原始資料。";
}
function selectView(enabled) {
  textMode = enabled;
  projection = undefined;
  poll();
}
$("binaryView").onclick = () => selectView(false);
$("textView").onclick = () => selectView(true);
for (const [id, source] of [
  ["viewStep", "brInterval"],
  ["viewTemp", "brTemp"],
]) {
  const view = $(id),
    original = $(source);
  view.innerHTML = original.innerHTML;
  view.value = original.value;
  view.onchange = () => {
    original.value = view.value;
    poll();
  };
  original.onchange = () => {
    view.value = original.value;
    poll();
  };
}
$("textZip").onclick = () => $("brDownload").click();

$("textLog").onclick = () => {
  const rec = cache.get(data.session);
  if (!rec || isLegacy()) return;
  try {
    const files = balloonFiles(rec, textStep(), textTemp());
    const manifest = JSON.parse(files["manifest.json"]);
    sendFile(
      rec.name +
        "-derived-" +
        textStep() +
        "s-" +
        manifest.temperature +
        ".txt",
      files[manifest.rx],
    );
  } catch (error) {
    toast(error.message);
  }
};

// The cursor is the replay row's frame count, never the live recording's end.
let messageKey, messageCut = 0, messageHeld = false, messageStop = 0;
function holdMessages(flag) {
  messageHeld = flag;
  $("holdMessages").textContent = flag ? "繼續" : "暫停";
}
// Count literal CSV headers separately from semantic decoder categories.
// Rebuild on rewind so a later line cannot leak into an earlier replay.
let headerView;
function originalHeaders(rec, stop) {
  if (headerView?.rec !== rec || stop < headerView.cursor)
    headerView = { rec, cursor: 0, counts: new Map() };
  const view = headerView;
  while (view.cursor < stop) {
    const line = rec.originalLines[view.cursor++];
    const tag = line.split(",", 1)[0];
    const row = view.counts.get(tag) || [tag, 0, ""];
    row[1]++;
    row[2] = line;
    view.counts.set(tag, row);
  }
  return table(["原文標頭", "計數", "最近原文"], [...view.counts.values()]);
}
function renderMessages() {
  const rec = cache.get(data.session);
  if (!isLegacy()) headerView = undefined;
  if (!rec) return;
  const stop = r.total || 0;
  const legacy = isLegacy(), converted = !legacy && textMode;
  const system = $("systemMessages").getAttribute("aria-pressed")==="true";
  const key = JSON.stringify([data.session,system, converted, converted && projection?.key]);
  if (key !== messageKey || stop < messageStop) {
    messageKey = key;
    messageCut = 0;
    holdMessages(false);
  }
  messageStop = stop;
  if (messageHeld || (page !== "messages" && $("workspace").dataset.pane !== "lines")) return;
  const start = Math.max(messageCut, stop - 200);
  let lines, label;
  if (system) {
    label = "系統訊息";
    lines = [
      "Satellight · "+(legacy ? "原生文字" : "二進位"),
      "相容對象 · National Cheng Kung University",
      "BalloonReceiver Software Version: 1.03.03",
      "任務 · "+data.session,
      ...(data.logs || []).slice(0,196).reverse().map(([time,kind,detail])=>clock(time)+" "+kind+" "+detail)
    ];
    if (messageCut) lines = lines.filter((_,i)=>i>=4 && data.logs[lines.length-i-1][0]>messageCut);
  } else if (legacy) {
    label = rec.config.brLive ? "COM 原文" : "匯入原文";
    lines = (rec.originalLines || []).slice(start, stop);
  } else if (converted) {
    label = "轉換文字 · 每 " + textStep() + " 秒";
    lines = projection.buckets.slice(-200).flatMap(bucket =>
      bucket.lines.map((line, i) =>
        line && bucket.received[i] > messageCut ? line.trimEnd() : null
      ).filter(Boolean)
    ).slice(-200);
  } else {
    label = "已驗證封包 · Payload HEX";
    lines = rec.frames.slice(start, stop).map(([id, seq, ms, kind, quality, hex]) =>
      ms + " ms  ID " + id + "  #" + seq + "  " +
      (s.types[kind] || "未知") + "  0x" + kind.toString(16).padStart(2,"0") +
      "  Q " + quality + "\n" + hex
    );
  }
  $("messageSource").textContent = label + " · 最近 " + lines.length + " 筆";
  const feed = $("messageFeed");
  const content = lines.join("\n") || (converted && projection.error) || "等待訊息…";
  if (feed.textContent !== content) {
    feed.textContent = content;
    feed.scrollTop = feed.scrollHeight;
  }
}
$("holdMessages").onclick = () => { holdMessages(!messageHeld); renderMessages(); };
$("clearMessages").onclick = () => { messageCut = $("systemMessages").getAttribute("aria-pressed")==="true" ? now() : messageStop; holdMessages(false); renderMessages(); };
$("restoreMessages").onclick = () => { messageCut = 0; holdMessages(false); renderMessages(); };
$("openMessages").onclick = () => show("messages");;

$("systemMessages").onclick = e => {
  const button=e.currentTarget;
  const on=button.getAttribute("aria-pressed")!=="true";
  button.setAttribute("aria-pressed",String(on));
  button.textContent=on?"逐筆":"系統";
  renderMessages();
};
