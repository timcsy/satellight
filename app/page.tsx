"use client";
import { Component, useEffect, useState, type ReactNode } from "react";
import type { Snapshot, Station } from "../lib/station";
import Dashboard from "../student/Dashboard";
import Cloud from "../components/Cloud";

class Guard extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p>自訂儀表板發生錯誤，請檢查元件。接收站仍在執行。</p>
    ) : (
      this.props.children
    );
  }
}
const bases = {
  window: "文字時間窗起點",
  simulation: "模擬時間",
  receive: "接收時間",
  reconstructed: "重建時間",
};
export default function Page() {
  const [tab, setTab] = useState(0),
    [station, setStation] = useState<Station>(),
    [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => {
    if (!station) return;
    const timer = setInterval(() => setSnapshot(station.snapshot()), 500);
    return () => clearInterval(timer);
  }, [station]);
  return (
    <main>
      <nav>
        {["地面站", "學生儀表板", "任務保存"].map((label, i) => (
          <button
            key={label}
            aria-pressed={i === tab}
            onClick={() => setTab(i)}
          >
            {label}
          </button>
        ))}
        <small>
          {snapshot?.source === "sim" ? "模擬" : snapshot?.source}{" "}
          {snapshot?.replay ? "回放" : ""}　{snapshot?.packets ?? 0}{" "}
          {snapshot?.source === "legacy" ? "行" : "封包"}
        </small>
      </nav>
      <iframe
        title="任務地面站"
        src="/station.html"
        allow="serial"
        className={tab === 0 ? "" : "behind"}
        onLoad={(e) =>
          setStation(
            (e.currentTarget.contentWindow as Window & { station?: Station })
              ?.station,
          )
        }
      />
      {tab === 1 && (
        <div className="content">
          <h1>學生儀表板</h1>
          {snapshot ? (
            <>
              <p>
                {snapshot.id}　·　第 {snapshot.sample} 筆　·　
                {snapshot.view === "converted"
                  ? "衍生文字"
                  : snapshot.source === "legacy"
                    ? "原始文字"
                    : "二進位解碼"}
                　·　{bases[snapshot.timeBasis]}（秒）
              </p>
              <Guard>
                <Dashboard snapshot={snapshot} />
              </Guard>
              <details>
                <summary>查看可用欄位及時間</summary>
                <pre>{JSON.stringify(snapshot.values, null, 2)}</pre>
              </details>
            </>
          ) : (
            <p>等候地面站資料…</p>
          )}
        </div>
      )}
      <section className="cloud" hidden={tab !== 2}>
        {station ? <Cloud station={station} /> : <p>等候地面站啟動…</p>}
      </section>
    </main>
  );
}
