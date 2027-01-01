const el = (id) => document.getElementById(id);
const hex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join(" ")
    .toUpperCase();
function packet(raw) {
  const bytes = new Uint8Array([
    83, 76, 1, 35, 1, 1, 0, 0, 0, 42, 0, 0, 0, 232, 3, 0, 0, 3, 0, 18, 0, 0, 0,
    0,
  ]);
  const view = new DataView(bytes.buffer);
  view.setInt16(20, raw, true);
  let crc = 65535;
  for (const b of bytes.slice(2, 22)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++)
      crc = ((crc << 1) ^ (crc & 32768 ? 0x1021 : 0)) & 65535;
  }
  view.setUint16(22, crc, true);
  return bytes;
}
function prepare() {
  el("encoded").hidden = true;
  el("note").textContent = "";
  el("sketch").textContent = "";
  const tag = el("tag").value,
    temp = el("temp").value.trim(),
    raw = Math.round(Number(temp) * 100);
  if (
    !/^\$?[A-Za-z][A-Za-z0-9_]*$/.test(tag) ||
    !/^-?\d+(\.\d{1,2})?$/.test(temp) ||
    raw < -32768 ||
    raw > 32767
  ) {
    el("note").textContent =
      "標頭以英文字母起頭，可加 $ 前綴及英數、底線。溫度範圍 −327.68 至 327.67，最多兩位小數。";
    return;
  }
  const prefix = tag + el("sep").value;
  el("sketch").textContent = `void setup() {
  Serial.begin(9600);
  int16_t raw = ${raw};
  Serial.print("${prefix}");
  Serial.println(raw / 100.0, 2);
}
void loop() {}`;
  return { raw, line: prefix + (raw / 100).toFixed(2) };
}
for (const id of ["tag", "temp", "sep", "line"]) el(id).oninput = prepare;
prepare();
el("encode").onclick = () => {
  const data = prepare();
  if (!data) return;
  const { raw, line } = data;
  if (el("line").value !== line) {
    el("note").textContent = "再檢查標頭、分隔符、正負號與小數位。";
    return;
  }
  const text = new TextEncoder().encode(line + "\r\n"),
    bytes = packet(raw);
  el("note").textContent = "正確！Serial.println 會在結尾補上 CR LF。";
  el("encoded").hidden = false;
  el("bytes").textContent = `文字　${line}\\r\\n　${text.length} bytes
ASCII　${hex(text)}

${(raw / 100).toFixed(2)} °C × 100 → ${raw} → ${hex(bytes.slice(20, 22))}
位元　${Array.from(bytes.slice(20, 22), (v) => v.toString(2).padStart(8, "0")).join(" ")}
標頭　${hex(bytes.slice(0, 19))}
資料　${hex(bytes.slice(19, 22))}
CRC　 ${hex(bytes.slice(22))}
完整 v1　${bytes.length} bytes（含 21 bytes 固定開銷）`;
};
el("save").onclick = () => {
  const code = el("sketch").textContent;
  if (!code) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([code + "\n"], { type: "text/plain" }),
  );
  link.download = "TemperatureLesson.ino";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
el("quiz").oninput = () => {
  el("result").textContent = "";
};
function question() {
  const raw = Math.floor(Math.random() * 9001) - 5000;
  const sample = packet(raw).slice(19, 22);
  el("quiz").value = hex(sample);
  el("answer").value = el("result").textContent = "";
  el("hint").open = false;
}
el("next").onclick = question;
question();
el("check").onclick = () => {
  const input = el("quiz").value.replace(/\s/g, "");
  if (!/^12[0-9a-f]{4}$/i.test(input)) {
    el("result").textContent = "請填入 12 開頭的三個十六進位位元組。";
    return;
  }
  const sample = Uint8Array.from(input.match(/../g), (x) => parseInt(x, 16));
  const raw = new DataView(sample.buffer).getInt16(1, true);
  el("result").textContent =
    el("answer").value === "$Temp," + (raw / 100).toFixed(2)
      ? `正確！${sample[1]} + ${sample[2]} × 256${raw < 0 ? " − 65536" : ""} = ${raw}，除以 100 得到 ${(raw / 100).toFixed(2)} °C。`
      : "再試一次。注意低位在前、負數與兩位小數。";
};
async function playback() {
  const data = await (await fetch("/lesson.json")).json();
  let groups, index, timer, rate, total;
  function stop() {
    clearInterval(timer);
    timer = null;
    el("play").textContent = "播放";
  }
  function step() {
    const block = groups[index++].join("\r\n") + "\r\n";
    total += block.length;
    const box = el("stream");
    box.textContent += block;
    box.scrollTop = box.scrollHeight;
    el("count").textContent = `${index} / ${groups.length} 組 · ${total} bytes`;
    if (index === groups.length) stop();
  }
  function reset() {
    stop();
    rate = Number(el("rate").value);
    groups = data[rate];
    index = total = 0;
    el("stream").textContent = "";
    step();
  }
  function play() {
    if (timer) return stop();
    if (index === groups.length) reset();
    timer = setInterval(step, rate * 1000);
    el("play").textContent = "暫停";
  }
  el("play").onclick = play;
  el("rate").onchange = reset;
  el("reset").onclick = () => {
    reset();
    play();
  };
  reset();
}
playback().catch(
  () => (el("count").textContent = "教材讀取失敗，請從地面站開啟。"),
);
