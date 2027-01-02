# 衛星端資料處理與傳輸

負責整合感測器，以各自頻率採樣並附上時間戳/品質，處理與打包資料；完整研究記錄寫入 SD，無線電另依鏈路預算排程下傳。

飛行端二進位 frame、初始欄位表示及分頻採集/SD/RF 邊界已有設計草案，見 [`../protocol/binary-format.md`](../protocol/binary-format.md)。這是可討論的設計基線，不代表程式已實作、格式已核准或硬體已驗證。

成大教材與 FSW Starter 是現有參考，實際介面與正式飛行規範仍須核對。

## 教師版 Arduino 練習

先執行 `../tools/arduino.sh` 產生任務版函式庫供下列測試使用。
[SateLink](../profile/README.md) 建議從 TelemetryBasic、TelemetryBatch 開始。
舊例 OneFlag、Direct、Temperature、MultiRate 與 StudentPolicy 仍可使用。
使用 USB 模擬練習，不必啟動網站。學生先完成 Unit J03 的文字格式，
核對 USB 與地面紀錄，再換編碼；應保留自己的原始程式與原始資料。

安裝 Arduino CLI、arduino:avr 1.8.8 和 simavr 後執行
`python3 ../Satellight-Archive/flight/measure.py`。比較基準為相同整數溫度、序號、記憶體輸出端。
測試韌體含計時與列印結果的程式碼。實際板卡和串口仍需另測。

## 地面站回讀

以 `python3 ../Satellight-Archive/legacy/temperature_batch.py rx.bin > samples.csv`
逐筆展開 0x23 和實驗 E2，時間採裝置的 32 位毫秒計數，溢位回繞。
保留實際接收順序及重複封包，CRC 失敗計數從標準錯誤輸出。
監控與舊版教材各批僅取末值；分析批內變化請用 CSV 或原始檔。

### SateLink 0.4 基準與回歸

可用 `python3 ../Satellight-Archive/flight/verify_avr.py` 在 simavr 執行 Uno 測試韌體，
並由地面站解碼，或加上解壓後的 SateLink 目錄測安裝包。
下表使用相同的 flight/measure.py、Arduino AVR 1.8.8 及 16 MHz ATmega328P。
輸入序號 42、溫度 26.31°C。時間為計時區段的 CPU 週期除以 16。
Flash 和全域 RAM 皆含測試程式、記憶體輸出埠，未計堆疊峰值。

| 路徑 | 0.3 → 0.4 微秒 | Flash B | 全域 RAM B |
| --- | ---: | ---: | ---: |
| Telemetry 文字 | 574.6 → 520.5 | 6286 → 5996 | 420 → 411 |
| Telemetry 二進位 | 251.3 → 207.8 | 6288 → 5518 | 420 → 399 |
| 二進位同步 USB | 784.0 → 697.4 | 6350 → 6064 | 505 → 496 |
| FastPrint | 225.9 → 183.6 | 3872 → 3762 | 352 → 328 |
| 直接定點 | 141.3 → 112.3 | 2124 → 2168 | 309 → 309 |

此向量的序號適用 AVR 短整數文字路徑。長序號、負數和失效訊號另驗證內容，
不應由上表外推執行時間。Teensy 適用可攜版 CRC，未量測其效能。
