# BalloonReceiver 教學回放格式

在「任務檔案」確認目前檢視的任務，選擇間隔與溫度測點，下載文字回放包。
降採樣只影響匯出的檔案。保留原始高頻二進位與完整任務資料庫，供下一屆重做研究。
回放包留存 manifest.json，以區分合成、實測衍生與原始資料。

## 產生範例

在 ground-station 執行以下命令。輸出目錄須為新目錄，避免覆寫既有教材。

~~~sh
python3 -B make_teaching_data.py ~/Satellight-Lesson
~~~

同一趟 1801 秒點的模擬任務提供下列輸出。

- Satellight-sim-v1.bin 是含全部封包類型的模擬原始檔。
  模擬採 400 count/V。若將此檔作為外部二進位匯入，需先設定七路倍率 0.0025、偏移 0。
  這僅為講習模擬用數值，不可沿用於真實 EPS。
- 1 秒版共有 1801 組，5 秒版有 361 組。兩份回放的資料夾須分開，因檔名可相同。
- 每組依序為溫度、七路電壓及定位。資料有效性不足時省略對應整行。這些範例不含真實飛行資料。

## 欄位與時間

工作坊 2026 完整講義 rev2 的 K17、K18 展示 $Temp、$ADC 與完整 NMEA。
講義明示為格式示意。兩位小數、大小寫及七路順序依範例與 br_monitor.cfg。
匯出採 ASCII、CRLF、無 BOM，數值列最後沒有逗號。GGA 由二進位欄位重建 UTC、
度分座標、定位品質、衛星數、HDOP 與 MSL 高度；沒有量測的 geoid 和差分資訊留空。
NMEA 的星號後為當列 XOR 的兩位大寫十六進位值。沒有有效 UTC 或定位則不產生該行。

時間窗以第一個有效 frame 的 uptime_ms 起算，按 32 位元回繞處理。
預設每 5 秒保留每類最後一筆，最後一個未滿的時間窗也保留。
時間索引標示時間窗起點，GNSS UTC 標示實際樣本時刻。跳過重複與晚到封包。
電力依 channel_id 0 至 6 排序。實測任務必須具備完整七路及校正參數才會產生 ADC。
缺失與無效原因見 manifest。可選內部、外部或散熱片溫度，預設內部。
教學輸出不包含額外科學欄位、TX、錯誤訊息或假造的飛行紀錄。

## 檔案與原版核對

- SerialPortRx 檔保存回放原文。檔名採臺灣時間、年月日、時分秒與物件編號 00。
  7D65FD–7D6613 使用初值 0 的位元組，每建立一次加 11。命令列可另指定 --port-index。
- BR 檔採同一啟動時間及三位分段號。78EDD6 以零初始化，78DF3F 遞增。
  匯出以時間窗模擬每 180 秒或寫入批次達 512000 bytes 輪替。
  原版受 Windows 計時器及分批讀取影響，檔案邊界可能不同。
- GPGGA 分檔按解析前的連續逗號補零規則產生，保留輸入校驗碼。
  空欄補零後校驗碼可能不再對應該行，故回放與標準 NMEA 驗證一律使用 RX。
- 以獨立 Windows 副本、虛擬串口配對測試。讓 BalloonReceiver 開啟一端，
  在解壓目錄執行下列命令。COM8 僅為另一端的例子，不得選擇實體電台。

~~~powershell
py -m pip install pyserial
py replay_br.py
py replay_br.py --virtual-port COM8 --baud 9600
py replay_br.py --compare "D:/test/Log"
~~~

最後一行須等原程式關閉後執行，只比較該次輸出的內容，BR 分段先串接。
未提供 --virtual-port 時不會寫入串口。

## 原版快速檔案回放

在獨立副本開啟 Map，取消勾選 Enable/Disable Refresh Plot。
指定解壓後的 `Log/SerialPortRx*.log`，勾選 Data From File，確認 File OK。
重新勾選 Refresh Plot，切到 Monitor 檢查筆數。原版會加速讀取。
關閉原版後執行 `py replay_br.py --compare-file "D:/test/Log"`。
檔案回放不經串口，只比對 BR 與 GPGGA，請使用該次獨立的輸出目錄。

Windows Server 2022 實測 30 分鐘教材每秒及每五秒各一組，兩者均通過。
測試直接填入檔案路徑，未驗證選檔對話框、實體串口、檔名或分段邊界。
