# 地面站對接

負責對接地面接收設備，接收與記錄資料、解析封包及回報通訊狀態，
並把資料交給後端。支援重複封包、遺失、錯誤與斷線的處理方案待設計。

實際序列埠、封包格式及與成大地面站軟體的相容性待確認。
地面站主動發射或補傳請求須先確認規範與實機條件。

## BalloonReceiver 整合盤點

工作坊資料夾目前有 `../../預安裝軟體/Balloon_Receiver/BalloonReceiver.exe` 執行檔、SQLite 相依 DLL 與設定資料庫、`Monitor/` 顯示欄位設定，以及 `Map/` 離線底圖和 `br_map.cfg`。監控設定列出溫度與 ADC 欄位；計數設定列出 GPGGA、ADC 和溫度。`Map/make_static_map.py` 說明地圖是以 OpenStreetMap XYZ 圖磚預先拼成靜態圖，資料夾內有成大與台南不同縮放層級的地圖圖檔。

目前已找到執行時輸出候選：`Log/SerialPortRx*.log`（原始串口接收候選）、`Log/GPGGA_*.log`（GNSS 記錄候選）、`Log/SerialPortTx*.log`、`Log/BR_*.log` 與 `Log/Err_*.log`。2027-01-01 12:40 左右觀察到 BalloonReceiver 正在執行並建立上述日誌，但檔案當時皆為 0 bytes；所以目前**尚無日誌內容可用來確認記錄格式或已成功收到資料**。

目前盤點到的是預編譯程式與資源，這個資料夾沒有找到 BalloonReceiver 原始碼專案。現有設定只能說明部分顯示項目和地圖中心/縮放設定，不能確認資料解析細節、是否能輸出 API/檔案/資料庫，或能否擴充自訂封包。`PDB`/`ILK` 除錯建置產物也不等於可維護的原始碼。

課程 Unit K PDF 已說明更直接的資料出口：接收端先 **Log 保存收到的全部 Raw Text**，再由另一個 **Decoder 決定哪些已辨識欄位進入 Monitor/Map**；不能解析的 `$UNKNOWN,...` 範例也明列為保留在 raw log。GS 硬體資料路徑是 E220 RX → CP2102/USB Serial → PC/BalloonReceiver。PuTTY 和 BalloonReceiver 都會獨占同一個 COM 埠，所以查 raw stream 後要先關閉 PuTTY，再讓 BalloonReceiver 開埠。來源：`../../講義/2026南方五校太空科技工作坊_完整講義_含索引_rev2.pdf` Unit K K9–K10、K25–K32；`../../教學程式/FSW_Starter/SECEP_FSW_學生實作指引_v2.0.pdf` 的 P3 說明各組可自訂遙測欄位，但欄位更動須同步更新地面站設定。

這支持一個不需 BalloonReceiver 原始碼的候選串接：發送可列印的 Base64 文字遙測列，讓 BalloonReceiver 先照常收埠並寫入 `SerialPortRx` raw log；本機 Satellight log-tail/decoder 讀該檔、解 Base64，再轉成共同 telemetry events 給儀表板。BalloonReceiver 未必會把 Base64 欄位顯示成 Monitor 數值，資料解析由我們的 adapter 負責。課程證據說明 unknown raw text 會保留，仍需用一筆資料確認目前版本對完整 Base64 列的實際記錄方式、換行與 flush 時機。

### 建議的查證順序

1. 用一筆測試遙測列確認 `SerialPortRx` raw log 內容、行結尾、更新/flush 與輪替方式，並比對 `GPGGA` decoded log；目前觀察到的 log 檔為 0 bytes，尚無可解析樣本。
2. 確認 Windows COM/baud 實際值、E220 RX 模式與 CP2102 接線；PuTTY 查完後關閉再啟動 BalloonReceiver，避免 COM 埠互斥。
3. 先做文字 Base64 行的接收/raw-log PoC，讓本機 adapter 對 raw log 解碼，再比對與自訂二進位/自有接收器的資料量、可靠度及整合成本。
4. 向成大確認自建接收器與取得原始碼的許可/介面。若獲准，可由自有 receiver 解析緊湊自訂封包；要讓 BalloonReceiver 同時運作時，再評估虛擬 COM 或格式轉譯。
5. 評估重用離線地圖時保留 OpenStreetMap 圖資授權與署名；底圖可幫助 GNSS 地圖呈現，和封包解析是獨立工作。

Web Serial 適合用 USB-UART 在桌面 Chrome/Edge 做本機概念驗證，但不是遠端 Vercel 伺服器的串口介面。正式飛行紀錄仍需地面端持續接收和本機保存，不應依賴前端分頁保持開啟。

## 傳輸模式與功能一致性（使用者提出的候選方向）

無論最後採哪條接收路徑，感測功能、事件資料模型、儀表板、記錄與 SD 緩衝規則應保持一致，差異限於 RF 線上編碼與頻寬成本。兩端候選設定：

| 模式 | 飛行端傳輸 | 地面端處理 | 狀態 |
| --- | --- | --- | --- |
| `custom_binary` | 自訂緊湊二進位封包 | 本組自有接收/解析器輸出共同 telemetry schema | 等成大確認自建接收是否可行並取得介面/原始碼 |
| `base64_text_compat` | 把二進位記錄轉成有界線/換行的 Base64 文字列 | BalloonReceiver 保存全部 raw text；本機 adapter 從 `SerialPortRx` raw log 解碼成共同事件 | Unit K 說明 raw unknown 也保存；完整列、log 更新/flush 仍需實測 |

Base64 封裝長度為 `4 * ceil(原始位元組數 / 3)`，再加訊息類型、序號、分隔符及檢查碼；實際 RF 流量須量測。Unit K 說明 raw logging 保留收到的字元，包括未知 Header；其 Monitor/Map decoder 只將已辨識欄位解碼。因此文字 Base64 列可走 raw-log 路徑而不要求 BalloonReceiver Monitor 解析 Base64，但須遵守可用文字/換行 framing 並實測 `SerialPortRx` 記錄。若要在 BalloonReceiver 的 Monitor 顯示這些數值，仍需調整受支援的設定或 decoder。

模式選擇需同時設定飛行端 encoder 與對應 ground decoder，並在飛行記錄中註明。建議在任務/飛行前切換；飛行途中改編碼需有兩端同步、封包版本標記與復原方案後才考慮。解析後均轉為[共同事件 schema](../protocol/README.md)，使 dashboard 和後續分析不依賴傳輸模式。

## 虛擬序列埠相容橋接（候選方案，尚未實作/驗證）

可由本組地面站服務獨占實體 CP2102 COM 埠，收到的位元組流分兩路處理：一份解析成共用遙測事件供本機儀表板使用，另一份送入虛擬 COM 配對埠讓 BalloonReceiver 照常讀取。

```text
E220 接收器 → CP2102 實體 COM → Satellight 地面站橋接器
                                      ├─ 解析、記錄 → 本機儀表板（WebSocket/API）
                                      └─ 原樣轉送或協定轉譯 → 虛擬 COM 配對埠 → BalloonReceiver
```

- 實體序列埠只由橋接器開啟；BalloonReceiver 開虛擬配對的另一端，避免多個程式搶開同一個 CP2102 COM 埠。瀏覽器從本機橋接器收資料，不再自行開同一實體埠。
- 若無線電送來的仍是 BalloonReceiver 已支援的 GGA/SOH 格式，先評估透明轉送；若飛行端改用本組二進位封包，須在虛擬埠前轉成 BalloonReceiver 能解析的舊格式，或確認官方解析器可更新。透明位元組轉送不會自動解決格式相容問題。
- 初期橋接設計採接收單向；虛擬埠送回的位元組預設不轉發至 E220。未確認頻道規範、既有行為和權限前不啟用地面端發射。
- 驗證需確認 CP2102 的 baud/資料位元/停止位/流控、虛擬 COM 配對驅動、BR 接收行為、位元組順序與速率、GPGGA/RX 日誌以及斷線/緩衝行為；使用測試輸入及硬體驗證後才能定案。
- 目前是架構候選。尚未選定虛擬 COM 工具、實作橋接器、確認 BR 的格式轉譯規則或實測資料遺失/延遲。
