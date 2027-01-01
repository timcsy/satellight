const $ = (id) => document.getElementById(id);
const tasks = {
  chat: [
    "兩端輪流發 Hello，對照發送與遠端接收。再由地面送 PING，試試 PINGX。切換頻道，觀察本地發送是否代表送達。",
    "終端請用 * 或 E0。開啟飛行端自動回答，只有完整 PING 才回 PONG。",
    "ASCII 可列印字元，送出時附加換行。",
  ],
  hello: [
    "先用正常通道建立基準，再一次只改一個條件。用序號算出缺號率，重複收到的筆數如何處理？",
    "地面設定 SECEP 或 E1。缺號率 =（已送出 − 可辨識的不重複序號）÷ 已送出。缺號可能來自解析失敗。",
    "SECEP,序號,Hello World",
  ],
  temp: [
    "比較測溫失敗、漏收、資料損毀。第 4 筆還有序號嗎？改成二進位再核對品質旗標。",
    "SECEP 或 23，預期 ID 需一致。測溫失敗仍傳序號，二進位旗標 04，佔位值不可作為讀數。",
    "SECEP,序號,TEMP,溫度或 NA",
  ],
  gps: [
    "先關閉兩個輸出，再分別開啟 USB、RF。找出每秒留下哪一筆，換底圖，最後模擬未定位。",
    "GGA 用 $GPGGA 或 20。文字 RMC 用 $GPRMC。校驗通過也可能無定位。比較相同時間窗的候選句和 TX。",
    "同一秒內僅取最後一筆校驗通過的指定句型。",
  ],
  monitor: [
    "先讓標頭相符，再故意改成 $Temperature。原始資料還在嗎？勾選整數，試算 250 × 0.01 − 1，再重解。",
    "預設 $Temp 第 2 欄。若文字送整數，倍率先設 0.01。二進位用 23，依 ID 取值。",
    "使用自訂標頭與分隔符。二進位改用類型和感測器 ID。",
  ],
  adc: [
    "從原始欄位找出電池電壓。交換電池與太陽能訊號，哪一筆低於 7.4 V？",
    "$ADC 或 40，第 3 欄是電池。原始 ADC 讀值 × 0.0025 換算為 V。",
    "$ADC,VepsG,Vbatt,Vsolar,TS,3V3,5V,3V3efuse",
  ],
};
function update() {
  const task = $("task").value;
  for (const e of document.querySelectorAll("[data-tasks]"))
    e.hidden = !e.dataset.tasks.split(" ").includes(task);
  ["mission", "help", "schema"].forEach(
    (id, i) => ($(id).textContent = tasks[task][i]),
  );
  for (const t of ["gps", "chat"]) {
    $(t + "Code").hidden = task !== t || !$("practice").checked;
    $(t + "Demo").hidden = task !== t || $("practice").checked;
  }
  $("textFields").hidden = $("rx").value === "bin";
  $("binaryFields").hidden = !$("textFields").hidden;
  $("run").textContent = task === "chat" ? "送出訊息" : "執行 10 筆模擬";
}
update();
$("config").oninput = () => {
  update();
  $("status").textContent = "設定待套用，下方為上次紀錄";
};
const runs = [];
let current,
  maps = {},
  mapVersion = 0;
const buffer = (hex) => Uint8Array.from(hex.split(" "), (s) => parseInt(s, 16));
function terminal(list) {
  return (
    list
      .map((r) => {
        const s = new TextDecoder().decode(buffer(r.hex));
        return `${r.ms} ms ${r.up ? "↑" : "↓"} ${/^[ -~]+\r\n$/.test(s) ? s.slice(0, -2) : r.hex.toUpperCase()}`;
      })
      .join("\n") || "無紀錄"
  );
}
function show(i) {
  current = runs[i];
  const { config: c, data: d } = current;
  $("results").hidden = false;
  $("history").value = i;
  $("review").disabled = c.task === "chat";
  $("received").textContent = terminal(d.rx);
  $("sent").textContent = terminal(d.tx);
  $("reconstructed").hidden = !d.rx.some((r) => r.text);
  $("rebuilt").textContent = d.rx
    .map((r) => r.text)
    .filter(Boolean)
    .join("\n");
  $("source").hidden = !d.trace.length;
  $("trace").textContent = d.trace.map((a) => a.join("  ")).join("\n");
  $("snapshot").textContent = JSON.stringify(c, null, 2);
  $("overview").textContent =
    `${$("history").selectedOptions[0].text} · 已送 ${d.tx.length} 筆，收到 ${d.rx.length} 筆 · 同批資料單向估算（未計回應、重送）文字 ${d.sizes[0]} B，二進位 ${d.sizes[1] ?? "不適用"}${d.sizes[1] ? " B" : ""}`;
  $("notes").value = current.notes || "";
  $("comparison").textContent = "";
  $("prediction").value = current.prediction || "";
  $("compare").disabled = $("prediction").disabled = !d.rx.some(
    (r) => r.value != null,
  );
  $("guess").value = current.guess || "";
  $("feedback").textContent = "";
  $("grade").disabled = $("guess").disabled = d.unique === null;
  $("decoded").hidden = true;
  $("summary").textContent =
    `符合標頭或類型 ${d.rx.filter((r) => r.hit).length} 筆 · ${d.unique === null ? "本輪不計缺號率" : `有效不重複序號 ${d.unique} · 缺號率 ${loss()}%`}`;
  $("values").textContent =
    d.rx
      .map((r) =>
        [
          r.ms + " ms",
          r.seq != null ? "#" + r.seq : "",
          r.status,
          r.value != null ? String(r.value) : "",
          r.point?.join(", "),
          r.alt != null ? r.alt + " m" : "",
          r.flags != null
            ? "flags 0x" + r.flags.toString(16).padStart(2, "0")
            : "",
          r.payload ? "payload " + r.payload : "",
        ]
          .filter(Boolean)
          .join("  "),
      )
      .join("\n") || "沒有收到資料，請先檢查通道";
  if (c.rx === "text" && c.header === "*")
    $("summary").textContent =
      "純終端顯示，請填入標頭後重解以取得序號、監控值與定位。";
  if (c.rx !== c.tx && c.task !== "chat")
    $("summary").textContent = "兩端格式不同，請先核對接收端的解碼方式。";
  if ((c.rx === "text" && c.header !== "SECEP") || c.rx !== c.tx)
    $("grade").disabled = $("guess").disabled = true;
  $("mapPanel").hidden = c.task !== "gps";
  draw();
}
function loss() {
  const d = current.data;
  return ((d.tx.length - d.unique) * 100) / d.tx.length;
}
for (const field of ["notes", "prediction", "guess"])
  $(field).oninput = () => {
    current[field] = $(field).value;
    if (field === "prediction") $("comparison").textContent = "";
    if (field === "guess") $("feedback").textContent = "";
  };
$("compare").onclick = () => {
  const x = $("prediction").value;
  const first = current.data.rx.find((r) => r.value != null);
  $("comparison").textContent =
    x !== "" && Math.abs(Number(x) - first.value) < 1e-6
      ? "正確"
      : "核對欄位、單位、倍率與偏移。";
};
$("grade").onclick = () => {
  const guess = $("guess").value;
  $("feedback").textContent =
    guess !== "" && Number(guess) === loss()
      ? "正確"
      : "再核對送出總數與有效的不重複序號。";
};
$("reveal").onclick = () => {
  $("decoded").hidden = false;
};
$("history").onchange = () => show(+$("history").value);
async function run(review) {
  const config = {};
  for (const e of $("config").querySelectorAll("input,select"))
    config[e.id] = e.type === "checkbox" ? e.checked : e.value;
  const base = current;
  if (review) {
    const gs = [
      "rx",
      "header",
      "delimiter",
      "kind",
      "expect",
      "column",
      "gain",
      "bias",
    ];
    for (const key in config)
      if (!gs.includes(key)) config[key] = base.config[key];
  }
  $("run").disabled = $("review").disabled = true;
  try {
    const response = await fetch("/lab", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    if (
      review &&
      data.rx.map((r) => r.hex).join() !== base.data.rx.map((r) => r.hex).join()
    )
      throw Error("接收紀錄不同，請重新送出");
    const idx = runs.length;
    runs.push({
      simulation: true,
      created: new Date().toISOString(),
      config,
      data,
      reviewOf: review ? runs.indexOf(base) + 1 : null,
    });
    $("history").add(
      new Option(
        `#${idx + 1} ${review ? "重解 " : ""}${config.task} OBC ${config.tx} / GS ${config.rx} · ${config.scene}`,
        idx,
      ),
    );
    show(idx);
    $("status").textContent = review
      ? "保留原始 RX，已套用新的解析規則"
      : "完成。本頁紀錄請在重整前下載。";
  } catch (e) {
    $("status").textContent = e.message;
  } finally {
    $("run").disabled = false;
    $("review").disabled = !current || current.config.task === "chat";
  }
}
$("config").onsubmit = (e) => {
  e.preventDefault();
  run(false);
};
$("review").onclick = () => run(true);
function download(blob, ext) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "simulation-" + (runs.indexOf(current) + 1) + "." + ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("rawFile").onclick = () =>
  download(new Blob(current.data.rx.map((r) => buffer(r.hex))), "rx");
$("report").onclick = () =>
  download(
    new Blob([
      JSON.stringify(
        {
          ...current,
          monitor: $("values").textContent,
          counter: $("summary").textContent,
          map: current.config.task === "gps" ? mapInfo() : null,
        },
        null,
        2,
      ),
    ]),
    "json",
  );
function mapInfo() {
  const file = $("chart").value;
  return { file, centerZoom: maps[file] };
}
function xy(lat, lon, z) {
  const n = 256 * 2 ** z;
  return [
    (lon * n) / 360,
    (-Math.asinh(Math.tan((lat * Math.PI) / 180)) * n) / (2 * Math.PI),
  ];
}
async function draw() {
  const version = ++mapVersion;
  if (!current || $("mapPanel").hidden) return;
  const canvas = $("track"),
    ctx = canvas.getContext("2d"),
    { file, centerZoom } = mapInfo();
  ctx.clearRect(0, 0, 640, 640);
  $("png").disabled = true;
  const points = current.data.rx.filter((r) => r.point).map((r) => r.point);
  $("location").textContent = points.length
    ? `${points.length} 筆定位 · ${points.at(-1).join(", ")}`
    : "沒有有效定位，請核對原句、設定及 Fix";
  if (!file) {
    $("location").textContent += " · 無本機底圖";
    return;
  }
  const image = new Image();
  image.src = "/map?file=" + encodeURIComponent(file);
  try {
    await image.decode();
  } catch {
    if (version === mapVersion) $("location").textContent += " · 底圖讀取失敗";
    return;
  }
  if (version !== mapVersion) return;
  const [lat, lon, z] = centerZoom,
    [cx, cy] = xy(lat, lon, z);
  ctx.drawImage(image, 0, 0, 640, 640);
  ctx.strokeStyle = "#074bd8";
  ctx.lineWidth = 4;
  ctx.beginPath();
  let visible = 0;
  for (const p of points) {
    const [x, y] = xy(...p, z),
      a = 320 + ((x - cx) * 640) / image.naturalWidth,
      b = 320 + ((y - cy) * 640) / image.naturalHeight;
    if (a >= 0 && b >= 0 && a < 640 && b < 640) visible++;
    ctx.lineTo(a, b);
    ctx.fillStyle = "#f04430";
    ctx.fillRect(a - 3, b - 3, 6, 6);
  }
  ctx.stroke();
  if (points.length && !visible) $("location").textContent += " · 超出底圖";
  ctx.fillStyle = "#101b26";
  ctx.fillRect(0, 600, 640, 40);
  ctx.fillStyle = "white";
  ctx.font = "16px sans-serif";
  ctx.fillText("SIM · " + file + " · " + visible + " fixes in view", 12, 626);
  $("png").disabled = false;
}
$("chart").onchange = draw;
$("png").onclick = () => $("track").toBlob((b) => download(b, "png"));
fetch("/info")
  .then((r) => r.json())
  .then((info) => {
    maps = info.maps;
    for (const key of Object.keys(maps).sort())
      $("chart").add(new Option(key, key));
    const near = Object.keys(maps).find(
      (k) => k.startsWith("NCKU") && maps[k][2] === 16,
    );
    if (near) $("chart").value = near;
    draw();
  });
