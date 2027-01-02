# Satellight 任務模組 0.18

課堂包先開根目錄 index.html。只使用任務站時，從 Satellight/index.html 開始。保留同層 maps.js。
新版使用 Rust 原生或 Wasm 核心，網頁用 JavaScript 處理畫面、Web Serial、IndexedDB、ZIP 與通訊模擬。
離線使用不需要安裝 Python、資料庫服務或開啟舊站。建置前不需下載任何地圖。

## COM 與離線使用

以桌面 Chrome 或 Edge 開啟單檔 Satellight.html。開發者可從儲存庫根目錄執行
`tools/web.sh`，需相鄰的 SateLink、Node、Rust 和 wasm32-unknown-unknown。
單檔與多檔版使用相同接收程式，不需要本機伺服器。部署網站請使用 HTTPS。
單檔內的底圖來自建置時指定的 SATELLIGHT_MAP，未指定時不附圖。

1. 關閉佔用 COM 埠的程式。在「接收／接收來源」確認接收板鮑率，課堂預設 9600、8N1。
2. 保留「由瀏覽器選擇 COM 埠」，按「連線並錄製」，在系統選擇器確認裝置。取消會保留原任務。
3. 已授權清單中的裝置編號只在目前頁面有效，和 Windows COM 編號無關。裝置移除後重新選擇。
4. 預設只聽取資料。確認封包有增加，再用「檔案」保存原始 RX 與接收索引。搬移網站前也請先匯出。
   本站支援 SateLink 二進位（含 AutoMessage）與 BalloonReceiver 原生文字。Message → 接收原文可查看還原內容，二進位可下載課堂原文。仍須另存 RX，遺失的封包無法從匯出檔復原。

## 直接使用 Unit J 與 BalloonReceiver

1. 在「接收 → 接收來源」選「BalloonReceiver 原生文字」。地面板 9600、Teensy USB 115200，均為 8N1。
   按「連線並錄製」選擇裝置。此模式不開啟寫入端，不回傳 E7/E9。
2. 「訊息 → 接收原文」顯示完整文字行。「診斷 → 文字監控」同時顯示 Counter 和 Monitor。
   UnitJ_02 的 SECEP,1,Hello World 可核對序號。UnitJ_03 的 SECEP,2,TEMP,26.31 可核對第四欄。
   NA、空欄、無效數值和缺欄顯示缺值。定位專用 GGA/RMC 顯示在地圖，有校驗碼時檢查校驗。
3. 「接收 → 文字設定」可讀取 br_counter.cfg、br_monitor.cfg（UTF-8 或 Big5），亦可直接編輯。
   只選一份會保留另一份草稿。先檢查再按「套用設定」，下次開啟文字任務生效。可下載 UTF-8 設定 ZIP。
   原廠兩檔不含 SECEP，回到 Unit J 時請按「填入課堂預設」並套用。
4. 設定以分號開頭表示註解，!SPACE 分組。先登錄 Counter 再登錄 Monitor。
   按大小寫和順序比對第一個相符前綴，長標頭應在前。上限 30 個標頭、每標頭 30 個監控欄位。
   Monitor 獨有的標頭不產生可見計數。例：Counter 填 $LAB,，Monitor 填 $LAB,2,0.1,-5,C,Probe,3,。
   傳入 $LAB,250 時，標頭算第 1 欄，第 2 欄乘 0.1 再減 5，顯示 20.0000 C。最後一欄 2–4 控制寬度。
5. 文字 COM 以 LF 結行，支援 CRLF。行時間取收到 LF 的批次時間，同批可同時。非空行才列入計數。
   單行超過 8192 bytes 或斷線前未結行只留在 RX。重連後分段號跳號，避免回放誤接斷行。
   保存完整接收分段 ZIP，解壓後從「檔案 → 匯入」選資料夾，可復原設定、原文及接收時間。
   單獨匯入文字檔預設只計 LF 完整行，可勾選採用未換行尾行，以 0.25 秒重建時間。原始 RX 和顯示文字的用途不同。

## 任務操作

1. 「飛行」先看高度、電池、溫度與地圖。點「回看」展開時間軸，按「回到即時」返回。
   地圖預設夜間配色，按「原色」可看原始底圖。桌機各頁右側切換定位、姿態、收訊，下方可選趨勢欄位。窄螢幕改用「趨勢」分頁。「科學」看五面光感和 IMU，RGB 長條採當前五面的共同最大值作為滿刻度，過期、飽和與無效的測點不繪製。電力小圖各自縮放，請用數值比較通道。「電力」也可設定自訂欄位。
   點錄製狀態或「診斷」查封包與儲存空間。「接收」可切換串口、校正或選擇 12 個正常與故障情境。
   模擬只用合成值，指令只記錄在模擬任務，不控制硬體。實體 ADC 需另填每通道倍率與偏移。
2. 匯入範例 loss.bin 後，到「檔案」切換「拼接」，按「重新拼接」。對比即時值、重建時間軸與事件輪廓。
   一格有資料不代表一秒內全部樣本都保留。下載原始 RX，重建 BIN 的序號為新編，
   不含原始錯誤、控制訊息與事件標記。先存原始檔與索引，再展開「其他匯出格式與分析資料」保存衍生結果。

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

依賴單向由 satellight 指向同層儲存庫 SateLink/station。通用層提供文字訊息轉換、wire、Stream、Feedback、
FEC、資料去重與重建、IndexedDB 交易。任務層規定欄位含義、校正、BR 檔名與 ZIP、
教學情境與操作介面。Rust 任務 crate 使用鎖定版 serde_json。新任務可以直接引用
satelink Rust crate 或 client.mjs 與 satelink.wasm，不需依賴本模組。

將兩個專案平放，從 satellight 執行。SATELLIGHT_MAP 未設定時可不含地圖建置；有底圖才測九圖和 PNG。

~~~sh
rustup target add wasm32-unknown-unknown
git -C ../SateLink rev-parse HEAD
cat SateLink.rev
export SATELLIGHT_MAP="/path/to/Balloon_Receiver/Map"
tools/mission.sh
node tests/boundary.mjs
node tests/classroom.mjs
node tests/reference.mjs
node tests/mission.mjs
node tests/duplex.mjs
node tests/mission-browser.mjs
node tests/balloon.mjs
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

依賴 [SateLink 0.18](https://github.com/timcsy/SateLink)，精確提交記在 [SateLink.rev](SateLink.rev)。
兩個儲存庫並排放置。建置前核對提交與檔案，避免混用不同版本的 Rust、WASM、Arduino 和動畫。
若本機尚未安裝，可在本目錄執行下列指令。請只對新複製的儲存庫執行 checkout。

~~~sh
git clone https://github.com/timcsy/SateLink.git ../SateLink
git -C ../SateLink checkout --detach "$(cat SateLink.rev)"
~~~

只建置 Arduino 時執行 `tools/arduino.sh`。
舊站的 Python 測試與飛行端基準程式使用同一份產生的 `dist/arduino/SateLink`，首次測試前也需執行此步驟。
完整建置用 `tools/mission.sh`，會重建通用檢視器和課堂包。建置後在本目錄執行 `tools/teensy.sh` 驗證兩份 ZIP。
使用 Teensy 1.62.0、USB Serial、內建 OneWire 與 DallasTemperature 4.1.0。
`tools/boards.sh` 另驗證舊 AVR 平台，不能將其效能當作 Teensy 實測。

通用範例由上游產生，任務端只套用 SECEP 標頭、事件判定與 profile 標頭檔。
保留 SatellightText、UnitJ、UnitK。請勿直接修改 dist。升級時更新提交檔，核對 API、格式及新範例，再完整驗收。

學生使用 dist/Satellight-Classroom.zip 內的 SateLink.zip，請勿同時安裝同名的通用庫。通用檢視器顯示事件代碼，任務站提供事件說明和地圖。歷史研究和舊版模擬在相鄰的 Satellight-Archive/history。

[通用文件與教學](https://timcsy.github.io/SateLink/) 由 SateLink 維護。
本機建置另產生 dist/workshop.html 供教師核對 23 題，兩個發放包均不含題庫。

執行 node tests/boundary.mjs 檢查核心與套件邊界。教師分支 CI 自動讀取鎖定的提交。本機開發不需要遠端。

## 顯示格式

上方的「二進位」顯示完整解碼資料。「轉換文字」沿用 BalloonReceiver 的時間窗與溫度來源，
將溫度、已校正七路電壓與有效定位轉成文字，再依文字更新儀表與地圖。
畫面最多保留最近 1500 個有轉換紀錄的時間窗，當前窗隨新樣本更新。
重播時畫面只看至游標，下載 TXT 或 ZIP 則包含整場任務，兩者共用 SerialPortRx 內容。
切換不改串口、回報或原始 RX。輸入本來就是文字時不能還原原始二進位封包。

## Message 逐筆訊息

主選單「訊息」與「飛行 → 訊息」共用同一個視窗。也可以從「診斷 → 封包 → 查看逐筆訊息」進入。最新一筆在下方，視窗最多保留最近 200 筆。
暫停只停止更新視窗，清空只隱藏已顯示的紀錄，復原可回到近期資料。倒帶時依播放位置重建。

- 「系統事件」預設保留原版校名和版本兩行，之後依事件追加串口、校驗與儲存訊息。
- 「封包檢視」僅限二進位，列出通過驗證的封包時間、來源 ID、序號、類型、品質與 payload HEX。錯誤見「最近事件」。
- 「接收原文」顯示原生文字行。若來源為二進位，依取樣區間顯示衍生的 BalloonReceiver 行。未結束的區間仍會更新，展開「當前時間窗」可核對。
- 匯入文字檔時顯示非空原文行。「診斷 → 封包」依第一個逗號前的完整文字計數，未知標頭也分開顯示。
  這項計數與解碼統計分開。檢視原始位元組仍應匯出 RX。

## 原版對照與 Raw Log

- 「飛行 → 訊息」保留逐筆原文。「系統事件」另列相容對象與事件。原廠 Message 在檔案回放時只顯示校名與版本。
- 「診斷 → 文字監控 → 對照原版 1.03.03」另列原版呈現方式，包括空單位不顯示、缺值補零與缺欄沿用。
  對照表只作辨識差異用，錯誤校驗的位置不會因此更新科學資料。序號欄位建議使用 count 單位。
- 原生文字任務在「檔案 → 文字回放」下載 Raw Log 包。SerialPortRx 是本站保存的輸入位元組，
  BR 串接後是同一份資料，請勿重複計入。GPGGA 為相容分檔，補零後不重算校驗。
  包內另存設定及接收索引，解壓後選整個資料夾回放。

## 串口中斷與關閉

1. 任務進行中，先按「停止接收」，等本機寫入完成，再下載原始檔及索引或接收分段包。
   瀏覽器如果停用 IndexedDB，請在關閉前另存檔案。直接關窗、瀏覽器崩潰及斷電都可能遺失在途資料。
2. 原生文字在接收端實際斷線時重試原裝置。裝置仍開啟時，半行停頓達 4.5 秒，
   下一批到達會另起一段。原有半行留在 RX，畫面「診斷 → 收訊品質」列出中斷半行數。
   這個門檻只套用至新文字 COM 任務，不限制完整兩行之間的間隔。
3. 只有原始位元組無法辨識斷線邊界。還原時請一併保存設定與索引，使用資料夾匯入。
   例如斷線前收到 $Temp,12，重連後收到 3 和換行，只看 RX 會誤認為 123。
4. 自動分檔預設為 180 秒或 512,000 bytes。按接收批次分段，跨程式的切點可不同。
   核對時請依檔序串接同一來源；SerialPortRx 與 BR 不是兩份不同的量測。
