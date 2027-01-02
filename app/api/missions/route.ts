import { Pool } from "pg";
import { createHash, timingSafeEqual } from "node:crypto";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10000,
});
const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
function denied(req: Request, write = false) {
  const key = process.env.STATION_WRITE_TOKEN;
  if (!process.env.DATABASE_URL || !key || key.length < 32)
    return json({ error: "雲端未設定，仍可使用本機接收與匯出" }, 503);
  const auth = Buffer.from(req.headers.get("authorization") || "");
  const allowed = [
    key,
    ...(write ? [] : [process.env.STATION_READ_TOKEN]),
  ].some((token) => {
    if (!token || token.length < 32) return false;
    const expected = Buffer.from("Bearer " + token);
    return expected.length === auth.length && timingSafeEqual(expected, auth);
  });
  if (!allowed) return json({ error: "需要有效的任務存取金鑰" }, 401);
}
const bad = () => json({ error: "任務資料或索引不符" }, 400);
const conflict = () =>
  json({ error: "既有紀錄不一致或順序有誤，已保留原始資料" }, 409);
const unavailable = () =>
  json({ error: "資料庫暫不可用，請確認連線與資料表" }, 503);
export async function GET(req: Request) {
  const deny = denied(req);
  if (deny) return deny;
  const q = new URL(req.url).searchParams,
    id = q.get("id");
  try {
    if (!id) {
      const result = await pool.query(
        "SELECT id,source,started_ms::float8 AS start,byte_count::float8 AS bytes FROM missions ORDER BY updated_at DESC",
      );
      return json(result.rows);
    }
    const pos = Number(q.get("pos"));
    if (!Number.isSafeInteger(pos) || pos < 0) return bad();
    const { rows } = await pool.query(
      "SELECT payload, rx_index AS idx,sha256, settings,source,started_ms::float8 AS start,byte_count::float8 AS bytes FROM raw_chunks JOIN missions ON missions.id=mission WHERE mission=$1 AND pos=$2",
      [id, pos],
    );
    const row = rows[0];
    if (!row) return json({ error: "找不到此段" }, 404);
    return json({ ...row, payload: row.payload.toString("base64") });
  } catch {
    return unavailable();
  }
}
export async function POST(req: Request) {
  const deny = denied(req, true);
  if (deny) return deny;
  if (
    !req.headers.get("content-type")?.startsWith("application/json") ||
    Number(req.headers.get("content-length")) > 650000
  )
    return bad();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return bad();
  const { id, source, start, pos, settings, idx, payload } = body;
  if (
    typeof id !== "string" ||
    !/^\d{17}-[0-9a-f]{8}-(sim|serial|indexed|binary|legacy)$/.test(id) ||
    !["sim", "serial", "indexed", "binary", "legacy"].includes(source) ||
    !id.endsWith("-" + source) ||
    !Number.isSafeInteger(start) ||
    start <= 0 ||
    !Number.isSafeInteger(pos) ||
    pos < 0 ||
    !settings ||
    typeof settings !== "object" ||
    Array.isArray(settings) ||
    JSON.stringify(settings).length > 64000 ||
    !Array.isArray(idx) ||
    idx.length > 1024 ||
    typeof payload !== "string" ||
    payload.length > 349528
  )
    return bad();
  const buf = Buffer.from(payload, "base64");
  if (!buf.length || buf.length > 262144 || buf.toString("base64") !== payload)
    return bad();
  let cursor = pos;
  for (const item of idx) {
    if (!Array.isArray(item) || item.length !== 5) return bad();
    const [time, offset, size, segment, original] = item;
    if (
      !Number.isSafeInteger(original) ||
      original < 0 ||
      original > offset ||
      !Number.isFinite(time) ||
      time < 0 ||
      offset !== cursor ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      !Number.isSafeInteger(segment) ||
      segment < 1
    )
      return bad();
    cursor += size;
  }
  if (cursor !== pos + buf.length) return bad();
  const digest = createHash("sha256").update(buf).digest("hex");
  const conn = await pool.connect().catch(() => null);
  if (!conn) return unavailable();
  try {
    await conn.query("BEGIN");
    const undo = async () => {
      await conn.query("ROLLBACK");
      return conflict();
    };
    await conn.query(
      "INSERT INTO missions(id,source,started_ms,settings) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [id, source, start, settings],
    );
    const result = await conn.query(
      "SELECT byte_count::float8 AS n,settings=$2::jsonb AS same,started_ms=$3 AS origin FROM missions WHERE id=$1 FOR UPDATE",
      [id, settings, start],
    );
    const { n, same, origin } = result.rows[0];
    if (!origin || !same || pos > n) return await undo();
    if (pos < n) {
      const check = await conn.query(
        "SELECT 1 FROM raw_chunks WHERE mission=$1 AND pos=$2 AND payload=$3 AND rx_index=$4::jsonb",
        [id, pos, buf, JSON.stringify(idx)],
      );
      if (!check.rowCount) return await undo();
    } else {
      await conn.query(
        "INSERT INTO raw_chunks(mission,pos,payload,rx_index,sha256) VALUES ($1,$2,$3,$4,$5)",
        [id, pos, buf, JSON.stringify(idx), digest],
      );
      await conn.query(
        "UPDATE missions SET byte_count=$2,updated_at=now() WHERE id=$1",
        [id, cursor],
      );
    }
    await conn.query("COMMIT");
    return json({ next: cursor, sha256: digest });
  } catch {
    await conn.query("ROLLBACK").catch(() => {});
    return unavailable();
  } finally {
    conn.release();
  }
}
