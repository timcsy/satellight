# Satellight 任務模組 0.17

從解壓後的 Satellight/index.html 開始。保留同層 maps.js、lab.html 與 lesson.html。
新版使用 Rust 原生或 Wasm 核心，網頁用 JavaScript 處理畫面、Web Serial、IndexedDB、ZIP 與練習流程。
離線使用不需要安裝 Python、資料庫服務或開啟舊站。建置前不需下載任何地圖。

## 課堂流程

1. 通訊實驗室的飛行端、地面端獨立設定。先用文字做終端對話、Hello、溫度、GPS、監控與 ADC。
   先預測發生缺號或欄位錯置時會看到什麼，再揭露結果。改接收端規則重解，核對 RX 位元組沒有改變。
2. 切換單端，觀察不匹配；兩端切換後用同一套情境比較大小、無效值、重複與 CRC。
   GPS 有競爭句型、壞校驗、半行和未定位。RMC 沒有高度，不自動補零轉為完整 GNSS。
3. 「Arduino 與手算解碼」先自行輸入完整一行，再查看序列化、下載 .ino 和練習反向解讀。
   工作坊 23 題保留原題及檢核值，請先完成自己的程式，版本與觀察可隨 JSON 下載。
   練習只模擬指定欄位，不編譯學生程式或開實體串口。
4. 地面站的六頁依序觀察地圖與四元數姿態、五面光感和 IMU、電源與自訂欄位、
   通訊品質及計數器、任務歷史、接收設定。內建 12 個正常與故障情境。
   模擬只用合成值，指令只記錄在模擬任務，不控制硬體。實體 ADC 需另填每通道倍率與偏移。
5. 匯入範例 loss.bin 後，到任務檔案按「重新拼接」。對比即時值、重建時間軸與事件輪廓。
   一格有資料不代表一秒內全部樣本都保留。下載原始 RX，重建 BIN 的序號為新編，
   不含原始錯誤、控制訊息與事件標記。先存原始檔，再保留衍生分析結果。

## 記錄與相容性

- Chrome 桌面離線測試。切換至回放可繼續接收。關閉網頁會停止接收，背景分頁可能遭節流。
  任務存入瀏覽器 IndexedDB，非舊站 SQLite。瀏覽器清理、配額、來源變更或搬動 HTML
  可能使紀錄無法讀取。實驗結束請下載 RX、索引與分段 ZIP，保留飛行端 SD。沒有實飛長錄保證。
- 單檔匯入上限 64 MiB。沒有索引時，文字按 0.25 秒排列，二進位用開機時間重建快照。
  舊文字接受 $Temp、$ADC、$GPGGA、$GNGGA。原任務資料夾可提供 rx.bin 或排序分段、
  index.csv 和選用的 config.json 或 settings.json。核對位移、長度和總長，依接收時刻重播。
  只採用有效校正，不移轉 events.db 的舊畫面、指令或設定歷史。離線重播與即時回報隔離。
- 實體串口為 8N1，預設只讀。啟用回報只傳 E7 與 E9。斷線重試不能保證捕獲斷訊期間資料。
  每次新任務重設回報狀態。UI 故障復原另開任務。瀏覽器檔案讀取、Chrome 硬體權限依環境而異。
- 「下載文字回放包」在 1、2、5、10、30、60 秒間隔挑選各類最後一筆直接量測。批次取末筆。
  未校正或未湊足七路的電壓不匯出。BR 分段、SerialPortRx、GPGGA 與 timeline.csv
  有舊版逐檔對照。ZIP 以無壓縮方式產生，附新版說明和來源資訊，沒有舊 Python 虛擬串口工具。
  原版 BalloonReceiver 的 Data From File 請選 SerialPortRx，勿選補零的 GPGGA 檔。
- 地圖為本機工作坊提供的靜態 OpenStreetMap 圖檔，© OpenStreetMap contributors。
  底圖外仍可查座標；方位、距離、近似仰角僅用於課堂。姿態為四元數驅動的 CSS 3D 示意。

## 邊界和建置

依賴單向由 satellight/ground-station-wasm 指向同層儲存庫 SateLink/station。通用層提供 wire、Stream、Feedback、
FEC、資料去重與重建、IndexedDB 交易。任務層規定欄位含義、校正、BR 文字轉出、
教學情境與操作介面。Rust 任務 crate 使用鎖定版 serde_json。新任務可以直接引用
satelink Rust crate 或 client.mjs 與 satelink.wasm，不需依賴本模組。

將兩個專案平放，從 satellight/ground-station-wasm 執行。SATELLIGHT_MAP 未設定時可不含地圖建置；有底圖才測九圖和 PNG。

~~~sh
rustup target add wasm32-unknown-unknown
../../SateLink/tools/build.sh
export SATELLIGHT_MAP="/path/to/Balloon_Receiver/Map"
tools/mission.sh
node tests/reference.mjs
node tests/mission.mjs
node tests/duplex.mjs
node tests/mission-browser.mjs
~~~

瀏覽器驗收需要 Playwright 與 Chromium。dist/Satellight-Offline.zip 依建置參數包含本機底圖，
請按授權範圍使用。原始碼與預設 CI 都不含工作坊地圖。Native 命令用法如下，br 回傳
JSON 內的 raw、gps、parts 和 timeline；CLI 未指定校正時不產生電壓資料。

~~~sh
dist/satellight-mission frames tests/data/loss.bin > frames.json
dist/satellight-mission history tests/data/loss.bin > history.json
dist/satellight-mission rebuild tests/data/loss.bin > rebuilt.bin
dist/satellight-mission br tests/data/loss.bin 5 18 > teaching.json
~~~

## 專案邊界與相容性

本版搭配 SateLink 0.18.0（e7a6939c781fe88090a841d19849d0ec4a631939）。兩個專案放在同一個父目錄。Rust 透過 Cargo 路徑引用，網頁引用核心的資料儲存模組。tools/arduino.sh 只在暫存目錄套用 profile 與既有範例，保留 SECEP、SatellightText、UnitJ、UnitK 和飛行事件策略。舊 flight/SateLink 留給原版對照，建置新版只從該目錄取範例。請勿把產生的 dist/arduino 當成上游維護。

學生使用 dist/Satellight-Classroom.zip 內的 SateLink.zip，請勿同時安裝同名的通用庫。先用課堂文字，再切換二進位。通用檢視器顯示事件代碼，任務站提供事件說明和地圖。歷史研究、舊版模擬和舊教材在 history，留給教師追溯。

執行 node tests/boundary.mjs 檢查核心與套件邊界。手動 CI 需要能公開讀取的核心儲存庫與提交 SHA。本機開發不需要遠端。
