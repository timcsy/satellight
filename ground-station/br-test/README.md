# BalloonReceiver 自訂欄位驗證

靜態分析對象為工作坊 Balloon_Receiver 目錄中的 Windows PE32。
EXE 的 CodeView RSDS GUID 與 PDB 識別碼相符。以下是此版本的虛擬位址，未執行 Windows 程式。

<!-- markdownlint-disable MD013 -->

| 位置 | 觀察 |
| --- | --- |
| QextReadBuffer::canReadLine_len 0x792e80 | memchr 搜尋 0x0A（LF） |
| CBRDataDev::parsing 0x793060 | readLine 後比對 0x2C（逗號），有計數及字串比對分支 |
| 0x793465–0x793485 | 一條分支呼叫 parsing4ext 後跳過一般數值處理，尚未確認所有觸發條件 |
| 0x793485 起 | 欄位迴圈含 30 欄界限，數值先 mulsd 再 addsd，符合設定檔的倍率及偏移 |
| CBRDataDev::processMonitor | 0x79445e 呼叫 addMonitorSpace，0x7948c9 呼叫 addMonitor |
| CBalloonReceiverDataDev::op_gpgga_process | 有專用定位處理函式，自訂數值顯示不代表地圖可用 |

<!-- markdownlint-enable MD013 -->

## Windows 離線測試

1. 複製整份 Balloon_Receiver，在副本 Monitor/br_counter.cfg 尾端加入下列一行，檔末保留空白行。

   ~~~text
   $RGBC,
   ~~~

2. 在副本 Monitor/br_monitor.cfg 尾端加入下列四行，保留原有 $Temp 及檔末空白行。沿用原本編碼。

   ~~~text
   $RGBC,2,1.0,0.0,count,Red,3,
   $RGBC,3,1.0,0.0,count,Green,3,
   $RGBC,4,1.0,0.0,count,Blue,3,
   $RGBC,5,1.0,0.0,count,Clear,3,
   ~~~

3. 使用已配對的虛擬串口，無須接無線電。重新啟動副本，開啟其中一端，另一端用串口工具以原始文字逐行傳送 input.txt，檔案已有 CRLF。
   記錄畫面及 Log/SerialPortRx* 在接收中、關埠後及結束程式後的內容。
4. 先確認 Temperature 顯示 25.5，再看 RGBC 計數是否增加、四欄是否依序顯示 101、202、303、606。
   UNKNOWN 用於檢查未設定的文字是否保留。這些均為預期結果，尚未實測。

若溫度也沒更新，先檢查串口配對、換行及原廠樣本格式。若只有溫度成功，分別核對新欄位是否建立、計數是否增加及原始文字是否存在。
Log 寫入時機與未知行保留行為尚未確認。

## 前綴、缺值與雙日誌測試

詳見[解析與功能分析](analysis.md)。另開乾淨的工作坊副本，套用上面的 RGBC 設定。只使用隔離的虛擬串口，兩端設相同速率與 8N1，
避免其他訊息混入。

1. 以原始檔案傳送 probe.txt 一次。不要自動加換行。內含混合 LF 與 CRLF，末尾 partial 刻意不換行。可逐行暫停觀察，
   保留每行原始結尾。
2. 預期 Temp 為 25.5，RGBC 計數增加兩次。第二筆以 RGBCx 開頭，預期覆蓋成 11、0、33、44。小寫、UNKNOWN、
   SAT 三筆預期未匹配。partial 預期只進原始紀錄。另一次移除 Counter 的 RGBC 設定再重啟，驗證僅 Monitor 能否顯示。
3. 在接收中、等待超過 180 秒後、停止監控後及退出後分別執行下列命令。以實際路徑取代檔名。Windows 錯誤 32 表示共享衝突，請記下出現階段。
   BR 若分檔，依時間順序列出同一場的所有分段，勿混入 RX。

~~~shell
python check_log.py SerialPortRxExample.log
python check_log.py BR_first.log BR_second.log
~~~

退出碼 0 表示逐位元組一致，1 表示有差異並列出第一處位置，2 表示讀取失敗。若只傳送上一節 input.txt，
加上 `--expected input.txt`。測試資料均為合成，未包含實際定位。
