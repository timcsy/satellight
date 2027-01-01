# 衛星端資料處理與傳輸

負責整合感測器，以各自頻率採樣並附上時間戳/品質，處理與打包資料；完整研究記錄寫入 SD，無線電另依鏈路預算排程下傳。

飛行端二進位 frame、初始欄位表示及分頻採集/SD/RF 邊界已有設計草案，見 [`../protocol/binary-format.md`](../protocol/binary-format.md)。這是可討論的設計基線，不代表程式已實作、格式已核准或硬體已驗證。

成大教材與 FSW Starter 是現有參考，實際介面與正式飛行規範仍須核對。

## 教師版 Arduino 練習

[SateLink](SateLink/README.md) 建議從 TelemetryBasic、TelemetryBatch 開始。
舊例 OneFlag、Direct、Temperature、MultiRate 與 StudentPolicy 仍可使用。
使用 USB 模擬練習，不必啟動網站。學生先完成 Unit J03 的文字格式，
核對 USB 與地面紀錄，再換編碼；應保留自己的原始程式與原始資料。

安裝 Arduino CLI、arduino:avr 1.8.8 和 simavr 後執行
`python3 flight/measure.py`。比較基準為相同整數溫度、序號、記憶體輸出端。
測試韌體含計時與列印結果的程式碼。實際板卡和串口仍需另測。

## 地面站回讀

以 `python3 ground-station/temperature_batch.py rx.bin > samples.csv`
逐筆展開 0x23 和實驗 E2，時間採裝置的 32 位毫秒計數，溢位回繞。
保留實際接收順序及重複封包，CRC 失敗計數從標準錯誤輸出。
監控與舊版教材各批僅取末值；分析批內變化請用 CSV 或原始檔。
