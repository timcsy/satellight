"use client";
import { useEffect, useState, useRef } from "react";
import type { Station } from "../lib/station";
import { api, download, uploader, type Mission } from "../lib/cloud";

export default function Cloud({ station }: { station: Station }) {
  const [local, setLocal] = useState<string[]>([]),
    [missions, setMissions] = useState<Mission[]>([]);
  const [token, setToken] = useState(""),
    [run, setRun] = useState(""),
    [active, setActive] = useState("");
  const [note, setNote] = useState("預設只保留在此瀏覽器。"),
    [detail, setDetail] = useState("");
  const working = useRef(false);
  async function refreshLocal() {
    const names = await station.local();
    setLocal(names);
    setRun((old) =>
      names.includes(old) ? old : station.snapshot()?.id || names[0] || "",
    );
  }
  useEffect(() => {
    void refreshLocal();
    const timer = setInterval(refreshLocal, 5000);
    return () => clearInterval(timer);
  }, [station]);
  useEffect(() => {
    if (!active) return;
    let stopped = false,
      timer: number;
    let push: ReturnType<typeof uploader> | undefined;
    async function step() {
      if (stopped) return;
      try {
        if (!push) push = uploader(await station.capture(active), token);
        const bytes = await push(() => stopped);
        if (!stopped)
          setNote("已核對 " + bytes.toLocaleString() + " B · 監看後續資料");
      } catch (error) {
        if (!stopped) {
          push = undefined;
          setNote(String(error) + " · 5 秒後重試，本機保留原始檔");
        }
      }
      if (!stopped) timer = window.setTimeout(step, 5000);
    }
    void step();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, station, token]);
  async function action(mission?: Mission) {
    if (working.current) return;
    working.current = true;
    setDetail("正在核對…");
    try {
      if (mission) {
        await download(station, token, mission);
        setDetail("已核對並下載接收包");
      } else {
        const result = await api(token);
        setMissions(result);
        setDetail(result.length + " 場任務");
      }
    } catch (e) {
      setDetail(String(e));
    } finally {
      working.current = false;
    }
  }
  return (
    <div className="content">
      <h1>任務保存</h1>
      <p>
        只同步所選任務的原始
        RX、接收時間索引與設定。金鑰只留在本頁記憶體，重新開啟後請再次授權。
      </p>
      <article>
        <label>
          存取金鑰{" "}
          <input
            type="password"
            autoComplete="off"
            disabled={!!active}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setMissions([]);
              setDetail("");
            }}
          />
        </label>
        <button disabled={!token} onClick={() => action()}>
          讀取雲端清單
        </button>
        <hr />
        <label>
          本機任務{" "}
          <select
            disabled={!!active}
            value={run}
            onChange={(e) => setRun(e.target.value)}
          >
            {local.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
        <button
          disabled={!run || !token}
          onClick={() => {
            setActive(active ? "" : run);
            setNote(
              active
                ? "已停止排程，已送出的請求仍可能完成"
                : "正在核對原始資料…",
            );
          }}
        >
          {active ? "停止同步" : "開始同步"}
        </button>
        <p role="status">{note}</p>
      </article>
      <h2>已保存任務</h2>
      <p>{detail}</p>
      {missions.map((m) => (
        <article key={m.id}>
          {m.id}　{m.bytes.toLocaleString()} B
          <button onClick={() => action(m)}>下載原始包</button>
        </article>
      ))}
    </div>
  );
}
