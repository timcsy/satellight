// All traffic stays on this page. Only the live receiver may opt in to feedback.
const enc = new TextEncoder(),
  dec = new TextDecoder();
const moduleBytes = Uint8Array.from(atob("@MODULE@"), (c) => c.charCodeAt(0));
const compiled = new WebAssembly.Module(moduleBytes),
  wasm = new WebAssembly.Instance(compiled).exports;
function call(op, b = new Uint8Array(), t = 0, raw = false, instance = wasm) {
  const p = instance.request(b.length);
  new Uint8Array(instance.memory.buffer, p, b.length).set(b);
  const ptr = instance.execute(op, t),
    bytes = new Uint8Array(instance.memory.buffer, ptr, instance.length());
  return raw ? bytes.slice() : JSON.parse(dec.decode(bytes));
}
function join(...chunks) {
  const b = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let i = 0;
  for (const chunk of chunks) {
    b.set(chunk, i);
    i += chunk.length;
  }
  return b;
}
function sendFile(name, content) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
const mapCatalog = JSON.parse("@MAPS@");
function mapPath(name) {
  return missionTiles[name];
}
const powerNames = ["VepsG", "Vbatt", "Vsolar", "TS", "3V3", "5V", "3V3efuse"];
const hexOf = (b) =>
  Array.from(b, (n) => n.toString(16).padStart(2, "0")).join(" ");
const unhex = (s) =>
  Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
function nmeaBody(s) {
  return (
    "$" +
    s +
    "*" +
    [...s]
      .reduce((a, b) => a ^ b.charCodeAt(0), 0)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase()
  );
}
function gpsLine(s) {
  const raw = s.split("*")[0];
  if (s.includes("*") && nmeaBody(raw.slice(1)) !== s.toUpperCase()) return;
  const f = raw.split(","),
    r = /^\$G[PN]RMC$/.test(f[0]);
  if (!r && !/^\$G[PN]GGA$/.test(f[0])) return;
  const fix = r ? +(f[2] === "A") : +f[6];
  if (!Number.isInteger(fix) || fix < 0 || fix > 255) return;
  if (!fix) return { fix: 0 };
  const coord = (a, b, pos, neg, max) => {
    const x = +a,
      d = Math.floor(x / 100),
      m = x - d * 100;
    if (
      !a ||
      d < 0 ||
      !(m >= 0 && m < 60) ||
      d + m / 60 > max ||
      ![pos, neg].includes(b)
    )
      throw Error("座標錯誤");
    return (d + m / 60) * (b === neg ? -1 : 1);
  };
  const j = r ? 3 : 2;
  if (!/^\d{6}/.test(f[1])) return;
  return {
    fix: 1,
    fix_quality: fix,
    latitude: coord(f[j], f[j + 1], "N", "S", 90),
    longitude: coord(f[j + 2], f[j + 3], "E", "W", 180),
    utc_time: f[1].slice(0, 6).match(/../g).join(":"),
    altitude_msl_m: r || !f[9] ? null : +f[9],
    satellites: r || !f[7] ? null : +f[7],
    hdop: r || !f[8] ? null : +f[8],
  };
}
function reply(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
