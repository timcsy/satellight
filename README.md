# satellight

教師備援版請從 [Rust / WASM 任務地面站](STATION.md) 開始。此專案引用獨立的 SateLink 0.18，飛行策略、BalloonReceiver 相容性與模擬資料都由本專案維護。

## 網站與學生開發入口

在儲存庫根目錄執行 `npm ci` 及 `npm run dev`。地面站持續負責 COM 接收、回放與 BalloonReceiver 轉換。
學生從 [儀表板元件](student/README.md) 開始，自行決定畫面。
[教師部署與任務保存](db/README.md)說明 Next.js、Vercel 和 Neon 的選配設定。
離線 HTML 保留獨立地面站，學生分頁與雲端管理需開啟網站版。

## 教師版快速入口

只建網頁可執行 `tools/web.sh`。完整課堂套件在兩個儲存庫並排放置且 SateLink 版本符合 [鎖定提交](SateLink.rev) 時，
執行 `tools/mission.sh`。完整環境和驗收方式見[建置說明](STATION.md)。

| 使用情境 | dist 內的檔案 |
| --- | --- |
| 可直接開啟的單檔網頁 | Satellight.html |
| 任務地面站、接收工具與任務版函式庫 | Satellight-Classroom.zip，解壓後開啟 index.html |
| 教師用完整 Arduino 範例 | Satellight-Arduino.zip |
| 只使用任務地面站 | Satellight-Offline.zip |

課堂包中的 SateLink.zip 和教師套件同名，請擇一安裝。
Arduino 教學、動畫與通用規格請看 [SateLink](https://timcsy.github.io/SateLink/)。
含工作坊底圖的本機套件請按授權範圍使用。

## 單一網頁專案

單機地面站執行時只需要桌面瀏覽器。開啟建好的 `dist/Satellight.html`，即可使用地圖、模擬、接收和回放。
要讀取 Windows COM，選「接收」→「接收來源」，確認鮑率，按「連線並錄製」，在瀏覽器視窗選擇接收板。
若網頁已知多個相同裝置，請用瀏覽器選擇器確認。接收結束請保留原始 RX 和索引。

- `app/station` 和 `wasm/src` 包含儀表板、Web Serial、IndexedDB 與 Rust／WASM 解碼。
- `profile`、`flight` 及 `protocol` 保留飛行端設定、驗證與通訊規格。
- [專案計畫](knowledge/plan.md)和[紀錄](knowledge/project-log.md)說明實驗與決策。
- `app` 包含網站頁面與 API，`components` 和 `lib` 負責共用元件、資料型別與同步。
- `db` 保存 PostgreSQL 結構，`runtime` 提供網站建置需要的 WASM 與本機儲存程式。
- 相鄰的 `Satellight-Archive` 保存 Python 舊站、飛行基準程式以及早期前後端原型。正式部署不需要封存資料。

## 重新驗證歷史版本

執行 `tools/arduino.sh` 建立任務版函式庫，再執行 `tools/compat.sh`。
此工具需完整 Git 歷史，從提交 `d152aef` 取回舊測試並配對本次建置的函式庫。
執行 `python3 -B -m unittest discover -s dist/compat/legacy` 前，請先安裝該目錄的 requirements.txt。
現行網頁與 366 組雙向傳輸測試可直接使用 tests 內的基準資料。

## 保守擴張的基本原則

**尊重教授原有的教學意圖，保留學生親手設計、實作、除錯與驗證的機會。**

每次新增或修改功能，都要先問「這個環節原本要讓學生學會什麼？」
介面和技術可以改進，原有功能、資料相容性和學習機會都要保留。
例如，飛行任務可採二進位傳輸，學生仍能自己約定文字格式、撰寫發送程式，
並從地面收到的原始資料驗證自己的設計。

開發與驗收請依照[教學影響檢核](knowledge/plan.md#教學影響檢核)。

## 科學資料保真原則

**任何壓縮、預測、降採樣或傳輸策略，都不得在未明確標示的情況下改變資料的科學意義。**
原始量測應獨立保存，衍生資料須可追溯到來源、時間、單位、品質與轉換方法。
區分感測器取樣、下行選樣和解碼結果。驗證無損時，必須說明比較起點與未涵蓋的資料。
