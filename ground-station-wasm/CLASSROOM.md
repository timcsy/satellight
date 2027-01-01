# Satellight 任務設定

解壓後開啟 index.html 進入任務地面站。Arduino 安裝、封包和程式範例見
[SateLink 文件](https://timcsy.github.io/SateLink/)。任務與通用版的函式庫同名，
Arduino IDE 請只安裝本包的 SateLink.zip。通用版標頭 SENSOR，任務版 SECEP。

| 連線 | 設定 |
| --- | --- |
| USB 檢查與溫度接收 | SateLink.html，選 Teensy 4.1 的 USB Serial，保留 115200 |
| 無線溫度接收 | SateLink.html，改選地面接收板的埠，依 UART 讀回值設定，課堂預設 9600、8N1 |
| 飛行監控、地圖、RX 保存與重建 | Satellight/index.html。離線測試檔為同目錄的 loss.bin |

RadioTemperature 讀取 U4（Pin 2，J5 留空），需 OneWire 和 DallasTemperature。
USB 始終輸出文字，BINARY_MODE 只影響 Serial2（RX2 腳 7、TX2 腳 8）。
上傳後會自動送出。改線前斷電，接電台前由助教確認天線、供電、頻率、功率和發射許可。

同一埠只開一個接收程式。保留兩端原始紀錄和設定，重啟後另存。NA 表示讀值無效，
仍算收到。此範例不會自動寫 SD。合成回放、降採樣匯出與重建檔請和原始 RX 分開保存。

### 自訂訊息與自動壓縮

開啟 AutoMessage，先用 USB 115200 在 SateLink.html 確認自己寫的
`$Science,26.31,1013.2,65.42`，再只把 BINARY_MODE 改成 1 重傳程式。
此例用固定模擬值，請自行定義欄位順序、精度與單位。自訂名稱不會自動對應任務地圖。
批次可自動選用 FOR，將各欄相對基準值的偏移打包。保真範圍從指定精度後的數值開始。
中途加入請等格式同步，缺包不可補零。請另存原始量測與時間，這個例子沒有寫入 SD。
