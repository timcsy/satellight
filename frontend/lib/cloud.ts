import type { Capture, Station } from "./station";
export type Mission = {
  id: string;
  source: string;
  start: number;
  bytes: number;
};
export async function api(token: string, query = "", body?: object) {
  const response = await fetch("/api/missions" + query, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "雲端請求失敗");
  return result;
}
function encode(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
async function part(token: string, id: string, pos: number) {
  const item = await api(
    token,
    "?id=" + encodeURIComponent(id) + "&pos=" + pos,
  );
  const bytes = Uint8Array.from(atob(item.payload), (c) => c.charCodeAt(0));
  if (!bytes.length || (await digest(bytes)) !== item.sha256)
    throw Error("原始檔驗證失敗");
  return { ...item, bytes };
}
// Verify the previously confirmed prefix on restart, then append only new bytes.
export function uploader(c: Capture, token: string) {
  let pos = 0,
    remote: number | undefined;
  return async (cancelled: () => boolean) => {
    if (remote === undefined)
      remote =
        (await api(token)).find((m: Mission) => m.id === c.id)?.bytes ?? 0;
    const end = c.size();
    if (Number(remote) > end) throw Error("雲端比本機長，請檢查任務");
    while (pos < end && !cancelled()) {
      if (pos < Number(remote)) {
        const saved = await part(token, c.id, pos);
        const local = c.read(pos, saved.bytes.length);
        if (
          (await digest(local.bytes)) !== saved.sha256 ||
          JSON.stringify(local.idx) !== JSON.stringify(saved.idx)
        )
          throw Error("原始資料或時間索引不一致");
        pos += local.bytes.length;
      } else {
        const { bytes, idx } = c.read(pos, Math.min(262144, end - pos));
        if (!bytes.length) throw Error("接收索引異常");
        const ack = await api(token, "", {
          id: c.id,
          source: c.source,
          start: c.start,
          settings: c.settings,
          pos,
          idx,
          payload: encode(bytes),
        });
        if (
          ack.next !== pos + bytes.length ||
          ack.sha256 !== (await digest(bytes))
        )
          throw Error("回執不符");
        pos = ack.next;
      }
    }
    return pos;
  };
}
export async function download(station: Station, token: string, m: Mission) {
  const out = new Uint8Array(m.bytes),
    index: number[][] = [];
  let settings: unknown,
    pos = 0;
  while (pos < m.bytes) {
    const piece = await part(token, m.id, pos);
    settings = piece.settings;
    out.set(piece.bytes, pos);
    for (const [t, offset, size, segment, original] of piece.idx) {
      if (offset !== pos) throw Error("索引不連續");
      if (original === pos) index.push([t, pos, size, segment]);
      else {
        const last = index.at(-1);
        if (
          !last ||
          last[1] !== original ||
          last[0] !== t ||
          last[3] !== segment
        )
          throw Error("分段不一致");
        last[2] += size;
      }
      pos += size;
    }
  }
  station.download(m.id, out, index, settings, {
    ...m,
    kind: "RX",
    index: "receive time, not sensor time",
  });
}
