let historySession;
const historyGroups = new Map();
const $ = (id) => document.getElementById(id),
  esc = (x) =>
    String(x)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
function options(id, obj) {
  let el = $(id),
    old = el.value;
  el.innerHTML = Object.entries(obj)
    .map(([k, v]) => '<option value="' + esc(k) + '">' + esc(v) + "</option>")
    .join("");
  if (Object.hasOwn(obj, old)) el.value = old;
}
const pairs = (a) => Object.fromEntries(a.map((x) => [x, x]));
const pages = {
  flight: "飛行",
  science: "科學",
  power: "電力",
  messages: "訊息",
  link: "診斷",
  archive: "檔案",
  settings: "接收",
};
let page = "flight",
  info = {},
  data = {},
  s = {},
  cfg,
  rows = [],
  r = {},
  v = {},
  session = "",
  end = 0,
  playing = false,
  init = false,
  busy = false,
  toastTimer;
// Each task has its own view. Keep mounted inputs and their values on switches.
for (const section of document.querySelectorAll("section:not(#flight)")) {
  const panels = [...section.querySelectorAll("[data-panel]")];
  const bar = document.createElement("div");
  bar.className = "switcher";
  section.querySelector("h1").after(bar);
  for (const panel of panels) {
    const tab = document.createElement("button");
    tab.textContent = panel.dataset.panel;
    tab.onclick = () => {
      for (const item of panels) item.hidden = item !== panel;
      for (const button of bar.children)
        button.setAttribute("aria-pressed", String(button === tab));
      if (panel.contains($("timelinePanel"))) drawHistory();
    };
    bar.append(tab);
  }
  bar.firstChild.click();
}
function show(id) {
  const moveFeed = (id === "messages") !== (page === "messages");
  page = id;
  if (moveFeed) {
    const feed = $("messageFeed");
    const offset = feed.scrollTop;
    (id === "messages" ? $("messages") : $("telemetry")).append($("textPanel"));
    if (init) renderMessages();
    requestAnimationFrame(() => {
      feed.scrollTop = messageHeld ? offset : feed.scrollHeight;
    });
  }
  $("workspace").dataset.page = id;
  $("nav").querySelector("[aria-current]")?.removeAttribute("aria-current");
  $("nav" + id).setAttribute("aria-current", "page");
  for (let k in pages) {
    $(k).hidden = k !== id;
    $("nav" + k).classList.toggle("on", id === k);
  }
  if (init && (id === "science" || id === "power")) update();
  if (id === "archive" && $("timelinePanel").clientWidth) drawHistory();

  draw();
}
const symbols = {
  flight: "M3 10 21 3l-7 18-3-8z",
  science: "M9 3h6M10 3v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8",
  power: "M14 2 4 14h7l-1 8 10-12h-7z",
  messages: "M3 4h18v13H9l-6 4zM7 9h10M7 13h6",
  link: "M3 19v-3m6 3v-7m6 7V8m6 11V4",
  archive: "M3 6q0-2 2-2h5l3 3h6q2 0 2 2v9q0 2-2 2H5q-2 0-2-2zM4 11h16",
  settings:
    "M12 12v9m-4 0h8M9 9a3 3 0 1 0 6 0 3 3 0 1 0-6 0M6 4q-5 5 0 10m12-10q5 5 0 10",
};
for (let [k, label] of Object.entries(pages)) {
  let b = document.createElement("button");
  b.innerHTML =
    `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${symbols[k]}"/></svg>` +
    label;
  b.id = "nav" + k;
  b.onclick = () => show(k);
  $("nav").append(b);
}
$("status").onclick = () => {
  show("link");
  $("link").querySelector(".switcher button").click();
};
function selectPane(name) {
  $("workspace").dataset.pane = name;
  for (const button of $("panes").children)
    button.setAttribute("aria-pressed", String(button.id === name + "Tab"));
}
selectPane("gps");
for (const button of $("panes").children)
  button.onclick = () => {
    selectPane(button.id.slice(0, -3));
    draw();
  };
const compact = matchMedia("(max-width: 760px), (max-height: 590px)");
compact.onchange = () => {
  if (!compact.matches && $("workspace").dataset.pane === "plot")
    selectPane("gps");
  draw();
};

$("review").onclick = () => {
  session = data.session;
  end = data.count;
  playing = false;
  poll();
};
function toast(msg) {
  $("toast").hidden = false;
  $("toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3500);
}
async function control(q) {
  try {
    await api("control", q);
    if (q.mode || q.recover) {
      live();
      await refresh();
    }
    if (q.config) {
      cfg = q.config;
      fields();
      toast("已儲存");
    }
    if (q.commands) toast("已記錄模擬指令");
    await poll();
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}
async function refresh() {
  info = await api("info");
  options("sessions", pairs(info.sessions));
  options("ports", { "": "由瀏覽器選擇 COM 埠", ...info.ports });
  $("serialNote").textContent = navigator.serial
    ? "選好鮑率後按「連線並錄製」，在瀏覽器選擇接收板的 COM 埠。請先關閉佔用該埠的序列監控工具。"
    : "此環境無法使用 Web Serial。請用桌面版 Chrome 或 Edge 開啟離線檔，或使用 HTTPS / localhost。";
  let labels = Array.from(
    new Set(
      Object.keys(info.maps).map((k) => k.replace(/_z[0-9]+[.]bmp$/i, "")),
    ),
  );
  options("region", pairs(labels));
  if (!init && labels.includes("NCKU")) $("region").value = "NCKU";
  levels();
}
function live() {
  session = "";
  end = 0;
  playing = false;
}
const num = (x, p = 2) => (Number.isFinite(x) ? x.toFixed(p) : "—"),
  clock = (t) =>
    t ? new Date(t * 1000).toLocaleTimeString("zh-TW", { hour12: false }) : "—";
function stale(k) {
  return !r.ts?.[k] || r.t - r.ts[k] > 4.5;
}
function tile(label, x, unit = "", warn = false) {
  return (
    '<div class="tile"><small>' +
    esc(label) +
    '</small><b class="' +
    (warn ? "warn" : "") +
    '">' +
    esc(x) +
    "<small>" +
    esc(unit) +
    "</small></b></div>"
  );
}
function metric(label, k, u, p = 2) {
  return tile(label, num(v[k], p), stale(k) ? "過期 / 缺值" : u, stale(k));
}
function lines(obj) {
  return Object.entries(obj)
    .map(
      ([k, x]) => "<div><span>" + esc(k) + "</span><b>" + esc(x) + "</b></div>",
    )
    .join("");
}
function table(head, body) {
  return (
    "<table><thead><tr>" +
    head.map((x) => "<th>" + esc(x) + "</th>").join("") +
    "</tr></thead><tbody>" +
    body
      .map(
        (a) =>
          "<tr>" + a.map((x) => "<td>" + esc(x) + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table>"
  );
}
let cleared = {},
  frozen = false,
  edit = -1;
function update() {
  let sim = data.session?.endsWith("sim"),
    replay = !!session;
  $("mode").textContent =
    (replay ? "回放 · " : "") +
    (sim
      ? "模擬資料"
      : data.session?.endsWith("legacy")
        ? (data.config.brLive ? "文字 COM · 接收時間" : "舊文字 · 重建時間")
        : data.session?.endsWith("binary")
          ? "二進位檔 · 重建時間"
          : data.session?.endsWith("indexed")
            ? "索引檔 · 原接收時間"
            : data.session
              ? "串口資料"
              : "待機");
  const recording =
    s.mode === "idle"
      ? "未錄製"
      : s.mode === "fault"
        ? "寫入異常"
        : s.mode === "sim"
          ? s.paused
            ? "模擬暫停"
            : "模擬錄製中"
          : s.connected
            ? "串口錄製中"
            : "串口重連";
  $("status").textContent = recording;
  $("status").classList.toggle("warn", s.mode === "fault" || !!s.disconnected);
  $("health").textContent =
    recording +
    "　" +
    s.count +
    " 筆　" +
    s.segments +
    " 段　瀏覽器剩餘 " +
    num(s.free / 1e9, 1) +
    " GB" +
    "　最後收訊 " +
    clock(s.last_rx) +
    "　缺口 " +
    (s.quality?.gap || 0) +
    " / CRC " +
    (s.quality?.crc || 0);
  if (s.disconnected)
    $("health").textContent += "　斷線自 " + clock(s.disconnected);
  $("cmdState").textContent =
    s.mode === "sim"
      ? ["28V", "PPS", "SAFE"]
          .map((k) => k + (s.commands[k] ? " 開" : " 關"))
          .join(" · ")
      : "僅限模擬";
  $("cmd").disabled =
    $("dry").disabled =
    $("dryBatch").disabled =
      s.mode !== "sim";
  for (let op of $("cmd").options)
    op.disabled =
      {
        PPS_START: s.commands.PPS,
        PPS_STOP: !s.commands.PPS,
        "28V_ON": s.commands["28V"],
        "28V_OFF": !s.commands["28V"],
      }[op.value] || false;
  if ($("cmd").selectedOptions[0]?.disabled) $("cmd").value = "NOP";
  let nofix = !v.fix || stale("fix"),
    warn = [
      s.error,
      s.disconnected ? "斷線自 " + clock(s.disconnected) : "",
      s.quality?.gap || s.quality?.crc
        ? "錄製缺口 " + (s.quality.gap || 0) + " · CRC " + (s.quality.crc || 0)
        : "",
      s.full ? "接收緩衝曾滿 " + s.full + " 次，請核對序號" : "",
      s.backlog >= s.threshold ? "串口積壓 " + s.backlog + " B" : "",
      r.t && (!r.rx || r.rx_age > 4.5) ? "收訊中斷" : "",
      nofix && (v.fix != null || !isLegacy()) ? "無有效定位，保留最後位置" : "",
      !textMode && !isLegacy() && stale("Tout") ? "外溫未更新" : "",
      v.TopQuality & 2 ? "頂面光感飽和" : "",
    ].filter(Boolean);
  $("recover").hidden = s.mode !== "fault";
  $("notice").hidden = !warn.length;
  $("notice").textContent = warn.join("　·　");
  $("stamp").textContent = (replay ? "回放 " : "接收 ") + clock(r.rx);
  $("stamp").title = data.session || "";
  $("playback").hidden = !replay;
  $("review").hidden = replay;
  $("review").disabled = !data.count;
  $("summary").innerHTML =
    tile(
      "海拔高度 · MSL",
      num(v.altitude_msl_m, 1),
      nofix ? "最後有效值" : "m",
      nofix,
    ) +
    metric("電池電壓", "Vbatt", "V") +
    (isLegacy()
      ? metric("內部溫度", "Tin", "°C")
      : textMode
        ? metric(
            $("brTemp").selectedOptions[0].textContent,
            tempKeys[textTemp() - 18],
            "°C",
          )
        : metric("外部溫度", "Tout", "°C"));
  $("linkBrief").textContent =
    (r.total || 0) +
    (isLegacy() ? " 行" : " 封包") +
    "　缺口 " +
    (r.stats?.gap || 0) +
    "　CRC " +
    (r.stats?.crc || 0);
  $("signalData").innerHTML = lines({
    已讀取: r.total || 0,
    序號缺口: r.stats?.gap || 0,
    "CRC 錯誤": r.stats?.crc || 0,
    重複: r.stats?.duplicate || 0,
    晚到: r.stats?.late || 0,
    無效: r.stats?.invalid || 0,
  });
  $("packetStats").innerHTML =
    tile(
      data.session?.endsWith("legacy") ? "已讀文字行" : "已驗證封包",
      r.total || 0,
      isLegacy() ? "行" : "frames",
    ) +
    tile(
      "缺口 / CRC",
      (r.stats?.gap || 0) + " / " + (r.stats?.crc || 0),
      "",
      !!(r.stats?.gap || r.stats?.crc),
    );
  if (isLegacy()) {
    const unknown = r.stats?.unknown || 0, bad = r.stats?.malformed || 0;
    $("linkBrief").textContent = (r.total || 0)+" 行　未知 "+unknown+"　格式錯誤 "+bad;
    $("signalData").innerHTML = lines({
      已讀文字行:r.total || 0, 未登錄標頭:unknown, 格式錯誤:bad,
      接收時間:data.config.brLive ? "實際接收" : "重建",
      傳輸格式:"文字 · LF", 封包CRC:"不適用"
    });
    $("packetStats").innerHTML = tile("已讀文字行",r.total || 0,"行") +
      tile("未登錄 / 格式錯誤",unknown+" / "+bad,"",!!(unknown || bad));
  }
  $("fix").innerHTML = lines({
    定位品質: nofix ? "失鎖" : v.fix_quality,
    "最後有效 UTC":
      v.utc_time ||
      (v.utc ? new Date(v.utc * 1000).toISOString().slice(11, 19) : "—"),
    "衛星數 / HDOP": nofix ? "—" : v.satellites + " / " + num(v.hdop),
    [r.bucketMs != null ? "定位時間窗起點" : "定位接收時間"]: r.ts?.latitude
      ? r.bucketMs != null
        ? "T+" + r.bucketMs / 1000 + " s"
        : sim
          ? "T+" + r.ts.latitude + " s"
          : clock(r.ts.latitude)
      : "—",
    緯度: num(v.latitude, 6),
    經度: num(v.longitude, 6),
  });
  $("att").innerHTML = lines({
    融合模式: v.mode === 2 ? "9D" : v.mode === 1 ? "6D" : "—",
    "Qw / Qx": num(v.qw, 3) + " / " + num(v.qx, 3),
    "Qy / Qz": num(v.qy, 3) + " / " + num(v.qz, 3),
  });
  let [qw, qx, qy, qz] = ["qw", "qx", "qy", "qz"].map((k) => v[k]),
    norm = Math.hypot(qw, qx, qy, qz);
  $("sat").style.visibility = norm && !stale("qw") ? "visible" : "hidden";
  if (norm)
    $("sat").style.transform =
      "rotateX(-26deg) rotateY(24deg) rotate3d(" +
      [
        qx,
        qy,
        qz,
        2 * Math.acos(Math.max(-1, Math.min(1, qw / norm))) + "rad",
      ].join(",") +
      ")";
  $("light").innerHTML = table(
    ["測點", "Red", "Green", "Blue", "Clear", "品質"],
    ["Top", "Bottom", "A", "B", "C"].map((k, i) => [
      ["頂面", "底面", "側面 A", "側面 B", "側面 C"][i],
      ...[..."RGBC"].map((c) => v[k + c] ?? "—"),
      stale(k + "R")
        ? "過期"
        : v[k + "Quality"] & 2
          ? "飽和"
          : v[k + "Quality"] & 1
            ? "正常"
            : "無效",
    ]),
  );
  if (page === "science") {
    const sensors = ["Top", "Bottom", "A", "B", "C"];
    const readings = sensors.map((side) => [..."RGB"].map((c) => v[side + c]));
    const peak = Math.max(1, ...readings.flat().filter(Number.isFinite));
    $("rgb").innerHTML = readings
      .map((values, i) => {
        const valid =
          !stale(sensors[i] + "R") && (v[sensors[i] + "Quality"] & 3) === 1;
        return (
          "<div>" +
          (valid
            ? values
                .map((x) =>
                  Number.isFinite(x)
                    ? '<i style="height:' + (100 * x) / peak + '%"></i>'
                    : "—",
                )
                .join("")
            : "—") +
          "<small>" +
          ["頂面", "底面", "側面 A", "側面 B", "側面 C"][i] +
          "</small></div>"
        );
      })
      .join("");
  }
  $("env").innerHTML =
    metric("內溫", "Tin", "°C") +
    metric("外溫", "Tout", "°C") +
    metric("散熱片", "Tsink", "°C") +
    metric("相對濕度", "RH", "%") +
    metric("氣壓", "Pa", "Pa", 0) +
    (v.independent_msl_m == null
      ? ""
      : metric("獨立海拔", "independent_msl_m", "m", 2));
  $("imu").innerHTML = table(
    ["IMU 原始值", "X", "Y", "Z"],
    ["a", "g", "m"].map((k, i) => [
      ["加速度", "陀螺儀", "磁力計"][i],
      ...[..."xyz"].map((c) => v[k + c] ?? "—"),
    ]),
  );
  const rails = ["VepsG", "Vbatt", "Vsolar", "TS", "3V3", "5V", "3V3efuse"];
  $("rails").innerHTML = rails
    .map((k, i) => metric(k + " · ADC " + (v["ADC" + i] ?? "—"), k, "V"))
    .join("");
  if (page === "power")
    for (const [i, cell] of [...$("rails").children].entries()) {
      const key = rails[i];
      const series = rows.slice(-60);
      const good = (p) => Number.isFinite(p.v[key]) && p.t - p.ts[key] <= 4.5;
      const values = series.filter(good).map((p) => p.v[key]);
      if (values.length < 2) continue;
      const lo = Math.min(...values),
        span = Math.max(0.1, Math.max(...values) - lo);
      const d = series
        .map((p, j) =>
          good(p)
            ? (j && good(series[j - 1]) && !p.gapBefore ? "L" : "M") +
              (j * 120) / (series.length - 1) +
              " " +
              (26 - (22 * (p.v[key] - lo)) / span)
            : "",
        )
        .join(" ");
      cell.insertAdjacentHTML(
        "beforeend",
        '<svg aria-label="近 60 筆，各通道獨立刻度" viewBox="0 0 120 30"><path d="' +
          d +
          '" stroke="currentColor" fill="none" stroke-width="1.7"/></svg>',
      );
    }
  let stats = r.stats || {};
  $("quality").innerHTML =
    Object.entries(isLegacy() ? {unknown:"未登錄標頭", malformed:"格式錯誤", truncated:"中斷半行"} : {
      gap: "序號缺口",
      duplicate: "重複",
      late: "晚到",
      crc: "CRC 錯誤",
      unknown: "未知類型",
      version: "版本",
      discarded_bytes: "略過位元組",
      malformed: "格式錯誤",
      invalid: "無效",
      truncated: "截斷",
      length: "長度錯誤",
    })
      .map(([k, l]) => tile(l, stats[k] || 0, "", !!stats[k]))
      .join("") +
    tile("目前任務 · RX 積壓峰值", s.peak, "B") +
    tile("目前任務 · 模擬 TX", s.tx, "筆") +
    (r.fast_gps_samples ? tile("定位副本補回", r.fast_gps_samples, "筆") : "") +
    (r.types?.[235] ? tile("單向補傳", r.types[235], "框") : "") +
    (r.types?.[234] ? tile("選擇性重傳", r.types[234], "框") : "") +
    (s.arq && !session
      ? tile("ARQ 等待補傳", s.arq.missing, "批") +
        tile("ARQ 待確認清單", s.arq.pages, "頁") +
        tile("ARQ 回報", s.arq.reports, "次") +
        tile("ARQ 過期清單", s.arq.expired, "頁", !!s.arq.expired)
      : "");
  renderBR();
  $("counter").hidden = !!isLegacy();
  $("counts").innerHTML = isLegacy() ? $("brTotals").innerHTML :
    ((session ? data.config : cfg)?.counters || [])
      .map(
        (c, i) =>
          "<span>" +
          esc(c.name) +
          " · " +
          (r.types?.[c.kind] || 0) +
          (session ? "" : ' <button data-id="' + i + '">移除</button>') +
          "</span>",
      )
      .join("") || "尚未指定";
  $("packets").innerHTML = isLegacy() ? originalHeaders(cache.get(data.session), r.total || 0) : table(
    ["類型", "計數", "最近 payload · HEX"],
    Object.entries(r.types || {}).map(([k, n]) => [
      s.types[k] || "0x" + Number(k).toString(16),
      n,
      r.hex[k],
    ]),
  );
  $("events").innerHTML = table(
    ["時間", "類別", "內容"],
    (data.logs || [])
      .filter(([t]) => t > (cleared[data.session] || 0))
      .map(([t, k, x]) => [clock(t), k, x]),
  );
  if (!$("brDownload").dataset.busy) $("brDownload").disabled = !data.session;
  $("rawHelp").hidden = !isLegacy();
  $("binaryHelp").hidden = $("binaryNote").hidden =
    $("brTemp").parentElement.hidden = $("brInterval").parentElement.hidden = !!isLegacy();
  $("brDownload").textContent = isLegacy() ? "下載 Raw Log 回放包" : "下載文字回放包";
  if (historySession !== data.session) {
    historySession = data.session;
    historyGroups.clear();
    $("historyPanel").hidden = $("historyChannel").hidden = true;
    $("outlineNote").hidden = true;
    $("historyNote").textContent =
      "依 E4 原始採樣時間排序。補傳紀錄只加入歷史資料。";
  }
  $("mergeHistory").disabled = !data.session || data.session.endsWith("legacy");
  $("fileStats").textContent = data.session
    ? "整場 " + data.count + " 筆快照　·　目前檢視第 " + (r.id || 0) + " 筆"
    : "";
  $("sessionName").textContent = data.session || "未選取任務";
  if ($("downloads").dataset.key !== data.session) {
    $("downloads").dataset.key = data.session;
    $("downloads").innerHTML = data.session
      ? Object.entries({
          raw: "RX 原始檔",
          index: "接收索引",
          gps: "定位 CSV",
          ...(data.session.endsWith("legacy")
            ? {}
            : {
                frames: "封包 CSV",
                sensors: "E4 逐筆 CSV",
                timeline: "補傳合併時間軸 CSV",
                outline: "事件輪廓 CSV",
                reconstructed: "重建回放 BIN",
              }),
          data: "感測 CSV",
          error: "錯誤 CSV",
          tx: "發送 CSV",
        })
          .map(
            ([k, l]) =>
              '<a href="/' +
              (k === "raw" || k === "index" || k === "reconstructed"
                ? k + "?"
                : "csv?kind=" + k + "&") +
              "session=" +
              encodeURIComponent(data.session) +
              '">' +
              l +
              "</a>",
          )
          .join("")
      : "";
    const links = [...$("downloads").querySelectorAll("a")];
    $("extraDownloads").replaceChildren(...links.slice(2));
    $("exports").hidden = links.length <= 2;
  }
  $("time").max = data.count || 1;
  $("time").value = r.id || 1;
  $("cursor").textContent =
    (r.id || 0) + " / " + (data.count || 0) + "　" + clock(r.wall);
  $("play").textContent = playing ? "Ⅱ 暫停" : "▶ 回放";
  $("pause").textContent = s.paused ? "繼續" : "暫停";
  $("scene").value = s.scene;
  $("speed").value = s.speed;
  const br = cache.get(data.session)?.br;
  let keys = Object.keys(v).filter((k) => typeof v[k] === "number" || (br && k.startsWith("monitor.")));
  if (
    $("channel").dataset.revision !== data.session + "-" + r.revision ||
    keys.join() != Array.from($("channel").options, (o) => o.value).join()
  ) {
    $("channel").dataset.revision = data.session + "-" + r.revision;
    options(
      "channel",
      Object.fromEntries(
        keys.map((k) => [
          k,
          k.startsWith("monitor.")
            ? br?.fields[+k.slice(8)]?.title || k
            : k.startsWith("custom.")
            ? (session ? data.config : cfg).fields[+k.slice(7)]?.label || k
            : {
                altitude_msl_m: "海拔高度 (m)",
                Vbatt: "電池電壓 (V)",
                Tout: "外部溫度 (°C)",
                Tin: "內部溫度 (°C)",
                sequence: "Unit J 序號",
              }[k] || k,
        ]),
      ),
    );
    if (!init && keys.includes("altitude_msl_m"))
      $("channel").value = "altitude_msl_m";
  }
  init = true;
  custom();
  draw();
}
async function poll() {
  if (busy) return;
  busy = true;
  try {
    let key = session,
      idx = end;
    let x = await api(
      "state?session=" + encodeURIComponent(key) + (idx ? "&end=" + idx : ""),
    );
    if (key !== session || idx !== end) return;
    data = x;
    s = x.status;
    rows = x.rows;
    r = rows.at(-1) || {};
    v = r.v || {};
    presentTelemetry();
    if (!cfg) {
      cfg = s.cfg;
      setup();
      await refresh();
    }
    update();
  } catch (e) {
    $("notice").hidden = false;
    $("notice").textContent = "瀏覽器資料流中斷 · " + e.message;
    console.error(e);
  } finally {
    busy = false;
  }
}
function canvas(id) {
  let c = $(id),
    w = c.clientWidth,
    h = c.clientHeight,
    d = devicePixelRatio;
  c.width = w * d;
  c.height = h * d;
  let ctx = c.getContext("2d");
  ctx.scale(d, d);
  return [ctx, w, h];
}
let dx = 0,
  dy = 0,
  tracking = true,
  img,
  key = "",
  drag;
function levels() {
  let z = Object.entries(info.maps || {})
    .filter(([k]) => k.replace(/_z[0-9]+[.]bmp$/i, "") === $("region").value)
    .map(([, a]) => a[2]);
  options("zoom", Object.fromEntries(z.map((n) => [n, "Z " + n])));
}
// Local tangent approximation for the classroom map, not a pointing controller.
function viewAngles(a, b, lat, lon, horizontalMetres, height) {
  const rad = Math.PI / 180,
    dl = (lon - b) * rad;
  const y = Math.sin(dl) * Math.cos(lat * rad);
  const x =
    Math.cos(a * rad) * Math.sin(lat * rad) -
    Math.sin(a * rad) * Math.cos(lat * rad) * Math.cos(dl);
  return [
    horizontalMetres > 0 ? (Math.atan2(y, x) / rad + 360) % 360 : null,
    Number.isFinite(height) && (height || horizontalMetres)
      ? Math.atan2(height, horizontalMetres) / rad
      : null,
  ];
}
function geo(lat, lon, z) {
  let n = 256 * 2 ** z;
  return [
    (n * lon) / 360,
    (-n *
      Math.asinh(
        Math.tan((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180),
      )) /
      (2 * Math.PI),
  ];
}
function map() {
  let [ctx, w, h] = canvas("map"),
    f = Object.keys(info.maps || {}).find(
      (k) =>
        k.replace(/_z[0-9]+[.]bmp$/i, "") === $("region").value &&
        info.maps[k][2] == +$("zoom").value,
    );
  if (!f) {
    $("outside").textContent = "缺少離線底圖";
    return;
  }
  if (key !== f) {
    key = f;
    img = new Image();
    img.onload = map;
    img.src = mapPath(f);
  }
  if (!img.complete || !img.naturalWidth) return;
  let [lat, lon, z] = info.maps[f],
    base = geo(lat, lon, z),
    scale = Math.max(w / img.width, h / img.height) * 1.1;
  function offset(a, b) {
    return geo(a, b, z).map((x, i) => (x - base[i]) * scale);
  }
  let pos = v.latitude != null ? offset(v.latitude, v.longitude) : null;
  if (tracking && pos) {
    dx = -pos[0];
    dy = -pos[1];
  }
  let x = w / 2 + dx,
    y = h / 2 + dy,
    W = img.width * scale,
    H = img.height * scale;
  if (!img.night) {
    const tile = document.createElement("canvas");
    tile.width = img.width;
    tile.height = img.height;
    const paint = tile.getContext("2d");
    paint.filter = "invert(1) grayscale(90%) contrast(1.16) brightness(1.6)";
    paint.drawImage(img, 0, 0);
    paint.filter = "none";
    paint.globalCompositeOperation = "screen";
    paint.fillStyle = "#102033";
    paint.fillRect(0, 0, tile.width, tile.height);
    img.night = tile;
  }
  const original = $("palette").getAttribute("aria-pressed") === "true";
  ctx.drawImage(original ? img : img.night, x - W / 2, y - H / 2, W, H);
  $("outside").textContent =
    pos && (Math.abs(pos[0]) > W / 2 || Math.abs(pos[1]) > H / 2)
      ? "超出底圖範圍，請切換區域或縮小"
      : "";
  ctx.lineWidth = 3;
  ctx.strokeStyle = original ? "#005ccb" : "#53fadb";
  ctx.beginPath();
  let pen = false;
  for (let [id, lat, lon] of data.trail || []) {
    let [a, b] = offset(lat, lon);
    ctx[pen === id - 1 && id > 1 ? "lineTo" : "moveTo"](x + a, y + b);
    pen = id;
  }
  ctx.stroke();
  let dist = [];
  let points = (session ? data.config : cfg).points;
  if ($("reference").dataset.key !== JSON.stringify(points)) {
    $("reference").dataset.key = JSON.stringify(points);
    options("reference", Object.fromEntries(points.map((p, i) => [i, p[0]])));
  }
  for (let [name, a, b] of (session ? data.config : cfg).points) {
    let [u, m] = offset(a, b);
    ctx.fillStyle = original ? "#122e51" : "#ffcf79";
    ctx.fillRect(x + u - 5, y + m - 5, 10, 10);
    ctx.font = "bold 13px system-ui";
    ctx.fillText(name, x + u + 8, y + m);
    if (pos) {
      let rad = Math.PI / 180,
        A = (v.latitude - a) * rad,
        B = (v.longitude - b) * rad;
      let km =
        12742 *
        Math.asin(
          Math.sqrt(
            Math.sin(A / 2) ** 2 +
              Math.cos(a * rad) *
                Math.cos(v.latitude * rad) *
                Math.sin(B / 2) ** 2,
          ),
        );
      const height =
        v.altitude_msl_m == null
          ? null
          : v.altitude_msl_m - points[dist.length][3];
      const [az, el] = viewAngles(
        a,
        b,
        v.latitude,
        v.longitude,
        km * 1000,
        height,
      );
      dist.push(
        "水平 " +
          num(km) +
          " km　相對高度 " +
          num(height, 1) +
          " m　方位角 " +
          (az == null ? "—" : num(az, 1) + "°") +
          "　仰角（近似） " +
          (el == null ? "—" : num(el, 1) + "°"),
      );
    }
  }
  if (pos) {
    ctx.beginPath();
    ctx.arc(x + pos[0], y + pos[1], 20, 0, 7);
    ctx.fillStyle = "#29ffd94a";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + pos[0], y + pos[1], 8, 0, 7);
    ctx.fillStyle = v.fix && !stale("latitude") ? "#00bba6" : "#8c8c8c";
    ctx.fill();
    ctx.strokeStyle = "white";
    ctx.stroke();
  }
  $("location").textContent = dist[+$("reference").value] || "等待定位";
  $("follow").classList.toggle("active", tracking);
}
function draw() {
  if (page === "flight") map();
  if (!$("chart").clientHeight || frozen) return;
  let [ctx, w, h] = canvas("chart"),
    k = $("channel").value,
    a = rows
      .slice(-Number($("window").value))
      .map((p) =>
        p.t - p.ts[k] <= 4.5 &&
        (!k.startsWith("custom.") || p.revision === r.revision)
          ? p.v[k]
          : null,
      ),
    b = a.filter(Number.isFinite);
  $("range").textContent = "";
  if (!b.length) return;
  let lo = Math.min(...b),
    hi = Math.max(...b);
  $("range").textContent = "最低  " + num(lo) + "　　 最高  " + num(hi);
  ctx.strokeStyle = "#2c3946";
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(0, 8 + (i * (h - 16)) / 3);
    ctx.lineTo(w, 8 + (i * (h - 16)) / 3);
    ctx.stroke();
  }
  ctx.strokeStyle = "#53ebcd";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  let pen = false;
  a.forEach((t, i) => {
    if (!Number.isFinite(t)) {
      pen = false;
      return;
    }
    let x = (i * w) / Math.max(1, a.length - 1),
      y = hi === lo ? h / 2 : h - 8 - ((t - lo) * (h - 16)) / (hi - lo);
    ctx[
      pen && !rows[rows.length - a.length + i].gapBefore ? "lineTo" : "moveTo"
    ](x, y);
    pen = true;
  });
  ctx.stroke();
  if (pen) {
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.arc(
      a.length === 1 ? 3 : w - 3,
      hi === lo ? h / 2 : h - 8 - ((a.at(-1) - lo) * (h - 16)) / (hi - lo),
      3,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}
const form = {
  label: ["標題", "光感 R"],
  group: ["群組", "光學"],
  unit: ["單位", "count"],
  version: ["版本", 1],
  kind: ["類型（十進位）", 16],
  sensor: ["感測器 ID", -1],
  offset: ["位移", 5],
  format: ["型別", ["H", "h", "I", "i", "B", "b", "f"]],
  scale: ["倍率", 1],
  bias: ["偏移", 0],
  precision: ["小數位", 0],
  width: ["寬度 1–4", 1],
  space: ["間距 px", 0],
};
function fields() {
  $("fieldList").innerHTML = cfg.fields
    .map(
      (f, i) =>
        '<div class="line">' +
        esc(f.group + " / " + f.label) +
        '<span><button data-edit="' +
        i +
        '">編輯</button> <button data-index="' +
        i +
        '">移除</button></span></div>',
    )
    .join("");
}
function custom() {
  let out = "",
    last = null;
  for (let [i, f] of (session ? data.config : cfg).fields.entries()) {
    if (last !== f.group) {
      last = f.group;
      out += "<h2>" + esc(last) + "</h2>";
    }
    let key = "custom." + i,
      value =
        stale(key) ||
        JSON.stringify(data.config?.fields[i]) !== JSON.stringify(f)
          ? undefined
          : v[key];
    out += tile(f.label, num(value, f.precision), f.unit).replace(
      'class="tile"',
      'class="tile" style="grid-column:span ' +
        f.width +
        ";margin-top:" +
        f.space +
        'px"',
    );
  }
  $("custom").innerHTML = out;
}
function setup() {
  setupBR();
  for (let k of ["baud", "limit", "seconds"]) $(k).value = cfg[k];
  $("calibration").innerHTML = [
    "VepsG",
    "Vbatt",
    "Vsolar",
    "TS",
    "3V3",
    "5V",
    "3V3efuse",
  ]
    .map(
      (k, i) =>
        '<div class="row"><b>' +
        k +
        " · ADC " +
        i +
        "</b>" +
        ["倍率", "偏移"]
          .map(
            (label, n) =>
              "<label>" +
              label +
              '<input type="number" step="any" value="' +
              esc(cfg.calibration[i]?.[n] ?? "") +
              '"></label>',
          )
          .join("") +
        "</div>",
    )
    .join("");
  $("points").innerHTML = cfg.points
    .map(
      (p) =>
        '<div class="row">' +
        p
          .map(
            (x, i) =>
              '<input type="' +
              (i ? "number" : "text") +
              '" step="any" value="' +
              esc(x) +
              '">',
          )
          .join("") +
        "</div>",
    )
    .join("");
  $("field").innerHTML =
    Object.entries(form)
      .map(
        ([k, [l, d]]) =>
          "<label>" +
          l +
          (Array.isArray(d)
            ? '<select name="' +
              k +
              '">' +
              d.map((v) => "<option>" + v + "</option>").join("") +
              "</select>"
            : '<input required name="' +
              k +
              '" type="' +
              (typeof d === "number" ? "number" : "text") +
              '" step="any" value="' +
              d +
              '">') +
          "</label>",
      )
      .join("") + "<button>新增欄位</button>";
  fields();
}
$("field").onsubmit = (e) => {
  e.preventDefault();
  let f = Object.fromEntries(new FormData(e.target));
  for (let k in f) if (typeof form[k][1] === "number") f[k] = +f[k];
  const next = cfg.fields.slice();
  next[edit < 0 ? next.length : edit] = f;
  control({ config: { ...cfg, fields: next } }).then((ok) => {
    if (ok) {
      edit = -1;
      $("field").reset();
      $("field").querySelector("button").textContent = "新增欄位";
    }
  });
};
$("fieldList").onclick = (e) => {
  if (e.target.dataset.edit != null) {
    edit = +e.target.dataset.edit;
    for (let [k, x] of Object.entries(cfg.fields[edit]))
      if ($("field").elements[k]) $("field").elements[k].value = x;
    $("field").querySelector("button").textContent = "更新欄位";
    return;
  }
  if (edit >= 0) {
    toast("請先完成編輯");
    return;
  }
  if (e.target.dataset.index != null)
    control({
      config: {
        ...cfg,
        fields: cfg.fields.filter((_, i) => i !== +e.target.dataset.index),
      },
    });
};
function save() {
  return control({
    config: {
      ...cfg,
      calibration: Array.from($("calibration").children, (row) => {
        const [scale, bias] = Array.from(
          row.querySelectorAll("input"),
          (x) => x.value,
        );
        return scale === "" ? null : [+scale, +bias];
      }),
      port: "",
      serialFormat: $("serialFormat").value,
      baud: +$("baud").value,
      limit: +$("limit").value,
      seconds: +$("seconds").value,
      points: Array.from($("points").children, (row) =>
        Array.from(row.children, (e, i) => (i ? +e.value : e.value)),
      ),
    },
  });
}
$("save").onclick = save;
$("connect").onclick = async () => {
  $("connect").disabled = true;
  try {
    const device = await choosePort($("ports").value);
    if (await save() && await control({ mode: "serial", device }) && cfg.serialFormat==="text") {
      show("flight");
      selectPane("lines");
    }
  } catch (e) {
    toast(e.name === "NotFoundError" ? "已取消選擇，原任務繼續" : e.message);
  } finally {
    $("connect").disabled = false;
  }
};
$("new").onclick = () => control({ mode: "sim" });
$("recover").onclick = () =>
  control({ recover: true }).then((ok) => {
    if (ok) {
      live();
      refresh();
    }
  });
$("stop").onclick = async () => {
  const button = $("stop");
  button.disabled = true;
  button.textContent = "等待最後一筆寫入…";
  try {
    if (await control({ mode: "idle" }))
      toast(liveRun.saveError || (db && liveRun.lastCommit ? "錄製已停止，接收資料已寫入本機" : "已停止，請另存原始檔"));
  } finally {
    button.disabled = false;
    button.textContent = "停止接收";
  }
};
$("scan").onclick = $("refresh").onclick = refresh;
options("scene", {
  normal: "正常飛行",
  nofix: "定位失鎖",
  stale: "外溫停止",
  saturation: "光感飽和",
  gap: "序號缺口",
  duplicate: "重複封包",
  silent: "收訊中斷",
  crc: "CRC 損壞",
  unknown: "未知封包",
  version: "版本錯誤",
  truncated: "截斷",
  storage: "磁碟異常",
});
options(
  "cmd",
  pairs([
    "NOP",
    "TIMESET",
    "TLM_FLUSH",
    "SAFE",
    "28V_ON",
    "28V_OFF",
    "PPS_START",
    "PPS_STOP",
  ]),
);
for (let id of ["speed", "rate"])
  options(id, { 1: "1×", 2: "2×", 4: "4×", 8: "8×" });
$("dry").onclick = () => control({ commands: [$("cmd").value] });
$("dryBatch").onclick = async () => {
  let f = $("batch").files[0];
  if (f) control({ commands: (await f.text()).trim().split(/\s+/) });
};
$("scene").onchange = (e) => control({ scene: e.target.value });
$("speed").onchange = (e) => control({ speed: +e.target.value });
$("pause").onclick = () => control({ paused: !s.paused });
$("step").onclick = () => control({ step: true });
$("load").onclick = () => {
  session = $("sessions").value;
  end = 1;
  playing = false;
  show("flight");
  poll();
};
$("live").onclick = () => {
  live();
  poll();
};
$("play").onclick = () => {
  if (!data.session) return;
  session = data.session;
  if (!end || end >= data.count) end = 1;
  playing = !playing;
  poll();
};
$("time").oninput = (e) => {
  session = data.session;
  end = +e.target.value;
  playing = false;
  poll();
};
$("map").onpointerdown = (e) => {
  tracking = false;
  drag = [e.clientX - dx, e.clientY - dy];
  $("map").setPointerCapture(e.pointerId);
};
$("map").onpointermove = (e) => {
  if (drag) {
    dx = e.clientX - drag[0];
    dy = e.clientY - drag[1];
    map();
  }
};
$("map").onlostpointercapture = () => (drag = null);
$("palette").onclick = () => {
  const original = $("palette").getAttribute("aria-pressed") !== "true";
  $("palette").setAttribute("aria-pressed", String(original));
  $("palette").classList.toggle("active", original);
  map();
};
$("home").onclick = () => {
  dx = dy = 0;
  tracking = false;
  map();
};
$("follow").onclick = () => {
  tracking = true;
  map();
};
$("region").onchange = () => {
  levels();
  $("home").click();
};
$("zoom").onchange = () => {
  dx = dy = 0;
  map();
};
$("channel").onchange = $("window").onchange = draw;
$("reference").onchange = map;
window.onresize = draw;
$("clearLog").onclick = () => {
  cleared[data.session] = data.logs?.[0]?.[0] || 0;
  update();
};
$("restoreLog").onclick = () => {
  delete cleared[data.session];
  update();
};
$("freeze").onclick = () => {
  frozen = !frozen;
  $("freeze").textContent = frozen ? "恢復圖表" : "暫停圖表";
  draw();
};
$("counter").onsubmit = (e) => {
  e.preventDefault();
  let c = Object.fromEntries(new FormData(e.target));
  c.kind = +c.kind;
  control({ config: { ...cfg, counters: [...cfg.counters, c] } });
};
$("counts").onclick = (e) => {
  if (e.target.dataset.id != null)
    control({
      config: {
        ...cfg,
        counters: cfg.counters.filter((_, i) => i !== +e.target.dataset.id),
      },
    });
};
$("source").onchange = () => { $("tailOption").hidden = $("source").value!=="legacy"; };
$("import").onclick = async () => {
  const f = $("sourceFile").files[0];
  if (!f) return toast("請選擇檔案");
  $("import").disabled = true;
  try {
    let res = await endpoint("/" + $("source").value, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: f,
    });
    let result = await res.json();
    if (!res.ok) throw Error(result.error);
    await refresh();
    $("sessions").value = result.name;
    $("load").click();
  } catch (e) {
    toast(e.message);
  } finally {
    $("import").disabled = false;
  }
};
show("flight");
poll();
let last = performance.now(),
  carry = 0;
setInterval(() => {
  let now = performance.now(),
    elapsed = now - last;
  last = now;
  if (playing && r.id === end && session === data.session) {
    carry += (elapsed * Number($("rate").value)) / 1000;
    if (!busy) {
      if (end >= data.count) playing = false;
      else
        for (let delta of data.deltas || []) {
          const step = session.endsWith("sim") ? 1 : delta;
          if (carry < step) break;
          carry -= step;
          end++;
        }
    }
  } else if (!playing) carry = 0;
  poll();
}, 250);

$("brDownload").onclick = async () => {
  const button = $("brDownload"),
    name = data.session,
    interval = $("brInterval").value;
  button.dataset.busy = "1";
  button.disabled = true;
  try {
    const response = await endpoint(
      "/balloonreceiver?" +
        new URLSearchParams({
          session: name,
          interval,
          temp: $("brTemp").value,
        }),
    );
    if (!response.ok) throw Error((await response.json()).error);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await response.blob());
    link.download = name + (name.endsWith("-legacy") ? "-RawLog.zip" : "-BR-" + interval + "s.zip");
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch (e) {
    toast(e.message);
  } finally {
    delete button.dataset.busy;
    button.disabled = false;
  }
};

function drawHistory() {
  const points = historyGroups.get($("historyChannel").value);
  if (!points?.length) return;
  $("historyPanel").hidden = false;
  const canvas = $("historyChart"),
    ctx = canvas.getContext("2d");
  const width = (canvas.width = canvas.clientWidth * 2);
  canvas.height = 300;
  const a = points[0][0],
    b = points.at(-1)[0];
  let lo = Infinity,
    hi = -Infinity,
    restored = 0,
    invalid = 0;
  for (const [, y, how, ok] of points) {
    if (how !== "live") restored++;
    if (!ok) {
      invalid++;
      continue;
    }
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  $("historyNote").textContent =
    points.length +
    " 筆 · 非即時 " +
    restored +
    " 筆 · 無效 " +
    invalid +
    " 筆 · 相對秒 " +
    a / 1000 +
    " – " +
    b / 1000 +
    (hi >= lo ? " · 範圍 " + lo + " – " + hi : "");
  for (const [t, y, how, ok] of points) {
    if (!ok) continue;
    ctx.fillStyle = how.startsWith("fec")
      ? "#ffe36b"
      : how === "replay" || how === "arq" || how === "simplex"
        ? "#ff944d"
        : how === "redundant" || how === "gps_copy"
          ? "#c7a1ff"
          : "#44d5cb";
    ctx.fillRect(
      3 + ((width - 10) * (t - a)) / (b - a || 1),
      146 - ((y - (lo + hi) / 2) * 270) / (hi - lo || 1),
      5,
      5,
    );
  }
}
$("historyChannel").onchange = drawHistory;
$("mergeHistory").onclick = async () => {
  const name = data.session;
  $("historyNote").textContent = "正在核對封包與採樣時間…";
  try {
    const res = await endpoint(
      "/csv?kind=timeline&session=" + encodeURIComponent(name),
    );
    if (!res.ok) throw Error("無法讀取歷史資料");
    const csv = await res.text();
    const summary = await endpoint(
      "/csv?kind=outline&session=" + encodeURIComponent(name),
    );
    const lines = summary.ok
      ? (await summary.text()).trim().split(/\r?\n/).slice(1)
      : [];
    if (data.session !== name) return;
    const groups = new Map();
    for (const line of lines) {
      const [flight, ms, event, offset, channel, source, count] =
        line.split(",");
      const key =
        flight +
        " · " +
        event +
        " " +
        ms +
        " ms · " +
        (channel === "accel" ? "加速度" : "角速度") +
        " " +
        source;
      if (!groups.has(key)) groups.set(key, Array(20).fill(0));
      groups.get(key)[+offset + 5] = +count;
    }
    $("outlineNote").hidden = !groups.size;
    $("outlineNote").textContent = [
      "事件前 5 秒 │ 事件起 15 秒　● 有有效樣本　· 缺測（每格一秒，有樣本仍可能缺筆）",
      ...Array.from(
        groups,
        ([key, counts]) =>
          key +
          "  " +
          counts
            .map((n, i) => (i === 5 ? "│" : "") + (n ? "●" : "·"))
            .join("") +
          "  " +
          counts.filter(Boolean).length +
          "/20 秒，" +
          counts.reduce((a, b) => a + b) +
          " 筆",
      ),
    ].join("\n");
    historyGroups.clear();
    const labels = {
      gps: [
        "UTC 秒",
        "緯度 E7",
        "經度 E7",
        "海拔 cm",
        "定位品質",
        "衛星數",
        "HDOP ×100",
      ],
      accel_raw: ["加速度 X", "加速度 Y", "加速度 Z"],
      gyro_raw: ["角速度 X", "角速度 Y", "角速度 Z"],
      pressure_pa: ["氣壓 Pa"],
      msl_cm: ["高度 cm"],
    };
    for (const line of csv.trim().split(/\r?\n/).slice(1)) {
      const [id, t, k, s, , q, how, , ...v] = line.split(",");
      (labels[k] || [k]).forEach((label, i) => {
        const key = id + " / " + s + " · " + label;
        const valid = (+q & 7) === 1 && (k !== "gps" || i >= 4 || +v[4] > 0);
        if (!historyGroups.has(key)) historyGroups.set(key, []);
        historyGroups.get(key).push([+t, +v[i], how, valid]);
      });
    }
    options("historyChannel", pairs([...historyGroups.keys()]));
    $("historyChannel").hidden = $("historyPanel").hidden = !historyGroups.size;
    if (historyGroups.size) drawHistory();
    else $("historyNote").textContent = "這個任務沒有 E4 樣本。";
  } catch (e) {
    $("historyNote").textContent = e.message;
  }
};
