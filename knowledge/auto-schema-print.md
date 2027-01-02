# 教授課程輸出與自動格式辨識

教師分支比較 SateLink 1568ec9 和 b986584。任務端套用相同 profile。單位為傳送的 Bytes，包含格式公告、框架與 CRC，不含電台實體層。傳輸時間相同時可比較所需頻寬。無回傳 ACK，不假設預載格式。

## 重跑

在 satellight 使用既有本機教學程式與已建好的任務站。執行 `python3 tests/course/compare.py` 再執行 `node tests/course/check.mjs`。第二輪在 Python 命令前加 `COURSE_IMU=1`。前版從同層 SateLink Git 讀取。公開 CI 只用合成資料。每輪在新進程執行 25 份的原版、Telemetry 文字、逐行二進位與多行合併。交替啟動前後版 31 次，計算全部課程 setup、六輪 loop 和 flush 的總時間中位數，排除檔案寫入。感測器與通訊埠為主機替身，delay 只移動模擬時鐘。

## 短測與延長測試

第一組沿用前版每輪額外推進一秒。第二組只把 F02、F03、F04 改為 120 輪，保留課堂程式 delay，移除這三份的額外一秒。其餘程式不變。第二組的 IMU 使用固定值，利於壓縮。另見 SateLink knowledge/transcript.md 中變動整數與跨時鐘回繞測試。

| 測試 | 原版文字 | Telemetry 文字 | 前版逐行 | 新版逐行 | 前版合併 | 新版合併 |
|---|---:|---:|---:|---:|---:|---:|
| 短測 B |6430|6430|11750|10755|8860|7670|
| 短測 μs |80.002|83.915|162.832|176.500|146.085|154.665|
| 延長 B |25012|25012|45494|28477|34966|14566|
| 延長 μs |235.458|291.415|571.497|555.541|512.457|475.248|

時間採用新版執行檔內的原版與文字對照。前版執行檔的原版與文字短測分別 78.914、85.295 μs，延長為 235.25、290.917 μs。CPU 計時有雜訊。原版沒有 SateLink 物件。主機 sizeof(Channel) 272 → 272 B，sizeof(AutoSchema) 640 → 672 B，兩者合計 912 → 944 B。文字模式不用執行格式推斷，但同一程式可能仍配置靜態儲存。不是整機 RAM、堆疊峰值或 Flash。未測 Teensy 4.1。

## 短測逐份比較

|課程|原文|前版逐行|新版逐行|前版合併|新版合併|
|---|---:|---:|---:|---:|---:|
|UnitB_01_External_LED_Blink|0|0|0|0|0|
|UnitB_02_Serial_Hello|90|228|228|228|228|
|UnitB_03_LED_Serial_Status|102|378|378|378|378|
|UnitB_04_Challenge1_Starter|0|0|0|0|0|
|UnitB_05_Challenge2_Starter|0|0|0|0|0|
|UnitC_01_NMEA_Reader|437|400|400|400|400|
|UnitC_02_TinyGPS_Reader|588|1410|1410|726|419|
|UnitC_03_Filter_Starter|0|0|0|0|0|
|UnitC_04_CSV_Starter|21|44|44|44|44|
|UnitD_01_External_DS18B20|148|309|267|286|262|
|UnitD_02_Onboard_U4|148|309|267|286|262|
|UnitD_03_ROM_Address_Scanner|804|1326|1326|1068|1068|
|UnitD_04_Dual_Temperature_Starter|324|462|462|462|462|
|UnitE_01_Raw_ADC|168|306|306|306|306|
|UnitE_02_Voltage_Conversion|456|864|670|594|466|
|UnitE_03_Low_Battery_Starter|456|864|670|594|466|
|UnitE_04_Simulated_ADC|591|1137|969|729|601|
|UnitF_01_I2C_Scanner|468|1158|1158|606|606|
|UnitF_02_9DoF_Reader|618|1158|921|756|423|
|UnitF_03_Serial_Plotter|168|288|248|288|248|
|UnitF_04_Rotation_Starter|192|330|252|330|252|
|UnitJ_02_Hello_Sequence|126|264|264|264|264|
|UnitJ_03_Temperature_Telemetry|117|144|144|144|144|
|UnitJ_04_GNSS_Starter|402|342|342|342|342|
|UnitJ_Challenge_PingPong_Starter|6|29|29|29|29|

## 延長的三份 IMU

|課程|原文|前版逐行|新版逐行|前版合併|新版合併|
|---|---:|---:|---:|---:|---:|
|UnitF_02_9DoF_Reader|12360|23160|14643|15120|3331|
|UnitF_03_Serial_Plotter|3360|5760|2288|5760|2282|
|UnitF_04_Rotation_Starter|3840|6600|2212|6600|2206|

## 保真與取捨

兩輪各有 21 份產生輸出，另外四份靜默。Unit J 的 GNSS 轉送及 PONG 只在測試副本填入，其他 starter 只驗證程式可執行路徑。模擬地面站每 13 B 接收，核對完整輸出與整檔儀表。保真邊界是 Print 產生的字節，含符號、空白與換行。未驗證實體匯流排、板上浮點格式或實飛時序。合併行共用首次列印時間，不能推回個別感測器的採樣時刻。原始量測、時基、單位、品質與校正仍須飛行端另存。缺批或無格式時不得補零。低頻公告若遺失，需等後續公告或離線重播；在最後一次公告前斷訊可能無法解碼。保留 RX。
