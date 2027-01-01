# satellight

教師備援版請從 [Rust / WASM 任務地面站](ground-station-wasm/README.md) 開始。此專案引用獨立的 SateLink 0.18，飛行策略、BalloonReceiver 相容性與模擬資料都由本專案維護。

## 教師版快速入口

在兩個儲存庫並排放置且 SateLink 版本符合 [鎖定提交](ground-station-wasm/SateLink.rev) 時，
執行 `ground-station-wasm/tools/mission.sh`。完整環境和驗收方式見[建置說明](ground-station-wasm/README.md)。

| 使用情境 | ground-station-wasm/dist 內的檔案 |
| --- | --- |
| 任務地面站、接收工具與任務版函式庫 | Satellight-Classroom.zip，解壓後開啟 index.html |
| 教師用完整 Arduino 範例 | Satellight-Arduino.zip |
| 只使用任務地面站 | Satellight-Offline.zip |

課堂包中的 SateLink.zip 和教師套件同名，請擇一安裝。
Arduino 教學、動畫與通用規格請看 [SateLink](https://timcsy.github.io/SateLink/)。
含工作坊底圖的本機套件請按授權範圍使用。

## 專案結構

探空氣球地面站與實驗資料平台。專案依職責分為四個部分：

- [frontend](frontend/README.md)：儀表板與資料視覺化。
- [backend](backend/README.md)：資料儲存與查詢服務。
- [ground-station](ground-station/README.md)：地面端接收與設備對接。
- [flight](flight/README.md)：衛星端資料處理與傳輸。

`frontend` 已有本機合成遙測 MVP，可直接開啟 [前端入口](frontend/index.html) 預覽。
此前端 MVP 尚未連接硬體、地面站、後端或資料庫。詳見[架構](knowledge/architecture.md)
與[專案計畫](knowledge/plan.md)。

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
