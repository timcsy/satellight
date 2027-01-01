# Satellight 教師備援地面站

在這台 Mac 雙擊 [啟動地面站.command](啟動地面站.command)，
開啟[本機儀表板](http://127.0.0.1:8765)。預設新建模擬任務，不開實體串口。
保持終端機運作，關閉分頁不會停止記錄。模擬到第 1801 筆自動暫停。
按「停止接收」結束任務，終端機按 Ctrl+C 關閉服務。

## 使用順序

1. 在飛行總覽切換成大或台南底圖、縮放、拖曳、跟隨，切換參考點查看距離和相對高度。
2. 在接收設定選情境，支援 1、2、4、8 倍、暫停和單步。磁碟異常會暫停，改回正常再繼續。
3. 在電力與監控新增欄位。預設示例為十進位類型 16、位移 5、H，對應模擬第一顆光感的 R。
   依序套用倍率與偏移。首位 ID 僅適用於第一位元組是感測器 ID 的類型。
   批次資料的第一位元組是筆數，請選 −1。內建解碼按各測點 ID 讀取。
4. 由任務檔案選擇任務回放。底部可跳轉、變速、暫停及回到即時。背景接收繼續。
   回放讀取 SQLite 快照，模擬每秒一筆、串口每秒約四筆。速度依名義頻率，非精確時間重演。
5. 切換至實體串口前先核對 8N1、鮑率與放飛規範。切換會結束當前任務。
   指令演練只在模擬模式記錄代號，程式沒有發送硬體指令的路徑。

## 安裝與資料

Python 3.11 以上。在 ground-station 目錄執行下列命令。服務只綁定本機。

~~~sh
python3 -m pip install -r requirements.txt
python3 -B server.py
~~~

工作坊底圖預設從專案外的「各校檔案/預安裝軟體/Balloon_Receiver/Map」載入。
換電腦時用環境變數 SATELLIGHT_MAP 指定含 br_map.cfg 與 BMP 的資料夾。
底圖為工作坊提供的 OpenStreetMap 靜態圖，僅涵蓋特定範圍。
並未打包或重新散布地圖。

預設任務目錄為 ~/Satellight-Missions，可用 --root 指定。設定和資料留在本機。
每個任務以 UTC 時間與 sim 或 serial 命名，含以下檔案。

- rx.bin 和 br-*.bin 保存原始輸入與輪替副本。index.csv 保存接收時間、位移、長度和分段。
- events.db 保存通過 CRC 的封包、遙測快照、軌跡及事件。config.json 為任務設定。
- 可匯出定位、感測快照、封包、錯誤、模擬指令 CSV 與 RX。
  精細時間分析應使用封包資料與批次內時間差。快照只保留最新值。

## 測試與範圍

~~~sh
python3 -B -m unittest discover -v
python3 -m pip install playwright
python3 -B verify_ui.py
~~~

介面測試使用已安裝的 Chrome、工作坊九張底圖與暫存任務目錄。
[驗收表](requirements.md)列出證據與待測範圍。
[通訊草案](../protocol/binary-format.md)與[舊版分析](br-test/analysis.md)供對照。
學生原型 frontend 不受此教師版服務影響。
