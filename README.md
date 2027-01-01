# satellight

探空氣球地面站與實驗資料平台。專案依職責分為四個部分：

- [frontend](frontend/README.md)：儀表板與資料視覺化。
- [backend](backend/README.md)：資料儲存與查詢服務。
- [ground-station](ground-station/README.md)：地面端接收與設備對接。
- [flight](flight/README.md)：衛星端資料處理與傳輸。

`frontend` 已有本機合成遙測 MVP，可直接開啟 [前端入口](frontend/index.html) 預覽。
其餘目錄仍在規劃階段；MVP 尚未連接硬體、地面站、後端或資料庫。詳見[架構](knowledge/architecture.md)
與[專案計畫](knowledge/plan.md)。

## 保守擴張的基本原則

**尊重教授原有的教學意圖，保留學生親手設計、實作、除錯與驗證的機會。**

每次新增或修改功能，都要先問「這個環節原本要讓學生學會什麼？」
介面和技術可以改進，原有功能、資料相容性和學習機會都要保留。
例如，飛行任務可採二進位傳輸，學生仍能自己約定文字格式、撰寫發送程式，
並從地面收到的原始資料驗證自己的設計。

開發與驗收請依照[教學影響檢核](knowledge/plan.md#教學影響檢核)。
