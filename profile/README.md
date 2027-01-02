# Satellight × SateLink 0.18

[通用 API 與入門指南](https://timcsy.github.io/SateLink/)。
本套件套用 Satellight 的 SECEP 標頭及 FlightPolicy，保留 SatellightText、UnitJ 和 UnitK。
Teensy 4.1 請選 USB Type → Serial。TelemetryBasic 用於 USB 檢查。
RadioTemperature 使用 OneWire、DallasTemperature 和 U4（Pin 2），USB 保留文字，
Serial2 以 9600、8N1 自動傳送。接電台前由助教確認發射條件。
Mega 範例採不同的 SD 與串口配置。歷代研究參考相鄰的 Satellight-Archive/history。

## 格式契約

Link 在二進位模式只接受指定的一種文法。UnitJ 取文字中的 uint32 序號，
UnitK 接受 $Temp,26.31，由建構參數指定起始序號（預設 1）。
感測器 ID 18、19、20 與任務 ID 由呼叫端提供，預設為 18、1。
數值須有兩位小數，可用負號或 NA。NA 設錯誤旗標，數值欄位不具物理意義。
文字標頭、字面格式和其他欄位不會藏在封包裡。未知格式拒送，不會自動傳成其他型別。
二進位 Link 固定 80 bytes 行緩衝（含字串終止及可能的 CR）。
每次 println 後檢查 status() 和 errors()，短寫或格式錯誤須記錄。
Print 回傳值代表接受的輸入字元數，不證明對端已收。輸出仍可能等待串口。

## 飛行端錄存與優先傳送

AdaptiveRadio 是選修範例，使用 Mega 2560、Arduino SD 1.3.0、CS 10、
Serial1 115200。僅用合成讀值，請先核對接線。用空白任務卡，
若已有 RAW.BIN 或寫入報錯會亮燈停機。請先保存既有資料。
每秒 flush 不保證突然斷電時最後一段落盤。實飛需另驗卡片延遲、供電及重啟策略。

1. 保留原始讀值、時間、來源、單位及品質。
2. 每次取得樣本先調用 raw.record，再傳給 SensorStream.add。
   raw.record 寫逐筆未壓縮 E4，可直接用地面站解碼。遇短寫會鎖住失敗狀態。
   舊 v1 可另開檔用 legacy 保存完整原封包。文字請另存原始位元組。
   另記任務 ID、來源、量程、校正及時鐘基準。採集前的量化或漏採無法復原。
3. 以 Downlink 作為各編碼器共用的輸出埠。每輪先更新 FlightState，
   呼叫 tick，再新增、poll 各通道，最後呼叫 send。在任務結束時 flush
   各通道並繼續 tick 和 send 到 pending 為零，最後同步關閉 SD。
   一個排程器限單一任務，所有下行封包都要經過它，避免序號重複。
4. `Downlink<16,128>` 的第三參數設為 false 時使用 FIFO。
   bytesPerSecond 是可調的有效位元組預算，0 表示停傳。依電台量測或外部
   回報更新，沒有自動探測通道容量。只傳入編碼器產生的完整 v1 封包。
   128 是單包上限，較大批次請相應增加容量。檢查 omitted、expired、
   oversized、errors。write 成功只代表已處理排程請求，無接收確認。
5. observe 只餵可信的獨立海拔公分值，也可自行設定 phase。
   trigger(Chute, millis()) 和 trigger(Impact, millis()) 由學生的事件判定觸發。
   預設事件 15 秒。這些是課程示範閾值，未經飛行驗證。
