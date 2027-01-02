import type { Snapshot } from "../lib/station";

// 改這裡即可選擇要觀察的量測。單位必須與解碼後的數值一致。
const fields = [
  ["altitude_msl_m", "海拔高度", "m", 1],
  ["Tout", "外部溫度", "°C", 2],
  ["Vbatt", "電池電壓", "V", 2],
  ["RH", "相對濕度", "%", 1],
  ["Pa", "氣壓", "Pa", 0],
  ["satellites", "衛星數", "顆", 0],
] as const;
const quality = {
  ok: "有效",
  missing: "缺測",
  invalid: "無效",
  stale: "過期",
  saturated: "飽和",
};
export default function Dashboard({ snapshot }: { snapshot: Snapshot }) {
  return (
    <section className="cards">
      {fields.map(([key, label, unit, digits]) => {
        const reading = snapshot.values[key];
        const status = reading?.quality ?? "missing";
        return (
          <article key={key}>
            <div>
              {label} <small>{key}</small>
            </div>
            <strong>
              {status === "ok" ? reading.value?.toFixed(digits) : "—"}{" "}
              <small>{unit}</small>
            </strong>
            <span data-quality={status}>{quality[status]}</span>
          </article>
        );
      })}
    </section>
  );
}
