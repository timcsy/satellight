import "./style.css";
export const metadata = { title: "Satellight · 任務工作站" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
