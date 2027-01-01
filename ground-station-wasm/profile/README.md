# Satellight × SateLink 0.18 · Arduino

入門請選 TelemetryBasic。自訂量測請選 Signal，進階修復才需要 EventRecovery。

在 Arduino IDE 以 ZIP 安裝，於範例選單開啟 SateLink。
先在 Teensy 4.1 選 USB Type → Serial，用 TelemetryBasic 練習。
RadioTemperature 會透過 Serial2 自動下傳，需助教確認發射條件。每次修改 BINARY_MODE 後須重新編譯上傳。
0 為文字，1 為二進位，接收端須另行選擇相同格式。序列監控視窗直接顯示二進位會有亂碼。

## 從 TelemetryBasic 開始

Arduino IDE 安裝後選「檔案 → 範例 → SateLink → TelemetryBasic」。
先用 USB 觀察文字，確認兩端認得標頭、欄位與序號，再把 BINARY_MODE 改為 1。
以下在已執行 initRF() 的課堂程式使用，TelemetryBasic 本身只接 USB。

~~~cpp
#include <SateLink.h>
#include "RF_Config.h"
#define BINARY_MODE 1
uint32_t seq = 1;

void setup() {
  initRF(); // 原課程 RF_Config.h 負責初始化，請保留原本的 include
  Telemetry.begin(RF_UART, BINARY_MODE);
  Telemetry.setDebug(Serial); // 選用，必須與 RF_UART 不同
}

void loop() {
  float c = 26.31f;
  Telemetry.print("SECEP,");
  Telemetry.print(seq++);
  Telemetry.print(",TEMP,");
  Telemetry.println(c, 2);
  delay(1000);
}
~~~

Telemetry.begin 只綁定已初始化的輸出埠，不改接腳、鮑率或無線電設定。
重綁會先送出舊埠的待送批次，成功後重設所有選項，未完成一行時拒絕重綁。
學生可保留完整字串 Telemetry.println(line)，或用上方四行直接傳數值。
文字模式可印一般文字，二進位僅接受下方約定的溫度格式。
若使用 K，請改用 Telemetry.begin(RF_UART, BINARY_MODE, SateLink::UnitK)。
printf 是限格式的完整一行，會自行換行，只支援以下對應文法，無任意格式推斷。

~~~cpp
// Unit J
Telemetry.printf("SECEP,%lu,TEMP,%.2f", seq++, c);
// Unit K（另一次練習）
Telemetry.printf("$Temp,%.2f", c);
~~~

## 取樣、除錯和壓縮

參考 TelemetryBatch。設定順序為 begin 後、第一筆資料前。
下列選項都可省略，請檢查每個呼叫的布林回傳值。

~~~cpp
Telemetry.setSampleRate(10);
if (BINARY_MODE) {
  Telemetry.setCompression(DELTA);
  Telemetry.setKeyframeInterval(5);
}
~~~

- setSampleRate 設定每秒輸出選樣頻率（1–1000，0 關閉），不啟動感測器。
  於行首判斷，第一筆通過。已篩掉的行為 Skipped，除錯埠仍會印出。
  逐筆模式保留 J 原序號，因此計算通訊缺號時請核對實際下行紀錄。
- DELTA 只支援二進位，預設等候上限 500 ms，可用第二個參數改毫秒數。
  setKeyframeInterval 設每批最多 1–32 筆，預設 5。每批自帶完整首值，
  下行以批次編號，不攜帶各筆文字序號。主迴圈常呼叫 Telemetry.poll()，
  停止前呼叫 Telemetry.flush() 送出剩餘資料。這不保證對端已收。
- setDebug 同步複製原始文字，可能阻塞；disableDebug 關閉複製。
  status、errors 與 debugErrors 可分別查最近結果、輸出錯誤計數和除錯寫入錯誤。
  狀態 Buffered 代表尚未成包。請從單一主迴圈依序呼叫，避免交錯兩筆。
- Telemetry 是單一資料流，另有多路或學生自訂需求時使用下列低階介面。
  舊 SatellightText.h、FastPrint.h 及 TemperatureBatch.h 均保留。
  若同時安裝舊庫且 IDE 出現同名標頭，請檢查編譯訊息中的實際庫路徑。

## 保留的練習

- OneFlag 保留 print、println 寫法。文字模式直接使用 Serial，
  二進位直接讀取各次呼叫的型別與數值，保留學生寫的 SECEP 序號。每四筆模擬一次 NA。
  先改壞標頭再復原，觀察 LED 與地面收到的序號。不要在資料埠混印除錯文字。
- Temperature 同時印出文字及十六進位預覽，供手算，沒有送出二進位。
- Direct 以百分之一度的有號整數呼叫 sendTemperature。編譯時決定格式，
  二進位路徑直接填入 v1，不經浮點格式化或字串解析。這是建議的效能路徑。
- MultiRate 用模擬訊號練習不同頻率。內溫輸入 20 Hz、下行選取 10 Hz，
  外溫 1 Hz。文字使用自訂 $Tin、$Tout，需自行約定接收規則。
  二進位啟用實驗批次。未寫入 SD，未做抗混疊濾波。真實感測器速率另驗。

## 從教學程式開始

OneFlag 的 BINARY_MODE 設為 0 時直接使用原生 Serial，設為 1 時使用 FastPrint。
下列四行保持相同。請先預測文字、核對實際輸出，然後再切換。

~~~cpp
downlink.print("SECEP,");
downlink.print(seq++);
downlink.print(",TEMP,");
downlink.println(c, 2);
~~~

原 J03 已用 snprintf 組好的字元陣列也能交給 downlink.println(line)。
此時仍須解析原文。若需同時印 USB 與傳送 RF，兩者須是不同輸出埠。
FastPrint 只接受上述分段方式、完整 C 字串，或 UnitK 的
`print("$Temp,")` 接 `println(c, 2)`。無效溫度可用 `println("NA")`。
任意字串切段請用原 Link。其他標頭不會被猜成溫度。檢查 status() 和 errors()。
浮點以原型別乘 100，四捨五入成百分之一度，半分界受浮點表示影響。
需精確保留已換算的整數時可用 printlnCenti(raw, ms) 或 Direct 範例。
FastPrint 的回傳值是此步是否接受，非原生 Print 的位元組計數。

## 學生自訂策略

StudentPolicy 把選樣、關鍵值與差分分開。先改 keepSample，比對兩種模式
留下的樣本，再改 restart 與 MyDifference。二進位每批獨立編號，批次不保留
每一筆原來的文字序號，須以時間和感測器識別。用教學原文留底做比對。
寫錯差分或超出範圍會整批退回絕對值。這項檢查只保證可逆，不會補回被篩掉的樣本。
自訂 submit 可取代整個封裝策略；自訂線上格式還需配對新的地面解碼器。
預設 OneFlag 逐筆輸出，不會自行降採樣、等待成批或執行學生的策略。

## 格式契約

Link 在二進位模式只接受指定的一種文法。UnitJ 取文字中的 uint32 序號，
UnitK 接受 $Temp,26.31，由建構參數指定起始序號（預設 1）。
感測器 ID 18、19、20 與任務 ID 由呼叫端提供，預設為 18、1。
數值須有兩位小數，可用負號或 NA。NA 設錯誤旗標，數值欄位不具物理意義。
文字標頭、字面格式和其他欄位不會藏在封包裡。未知格式拒送，不會自動傳成其他型別。
二進位 Link 固定 80 bytes 行緩衝（含字串終止及可能的 CR）。
每次 println 後檢查 status() 和 errors()，短寫或格式錯誤須記錄。
Print 回傳值代表接受的輸入字元數，不證明對端已收。輸出仍可能等待串口。

## 實驗性批次

TemperatureBatch 每路一個物件，共用同一條下行的 next 序號。
呼叫 add，主迴圈定期 poll，停止前 flush，檢查每次回傳值。
達到筆數或等待上限就結束批次。時間上限以實際呼叫 poll 的時機為準。
單筆與無效量測走 0x23。舊 DELTA 多筆走 0xE2，每包首筆為絕對值，
後續差超出 −128 至 127 就整包改用完整值。關閉差分可將第五個建構參數設 false。
每包獨立，掉包後不必等其他關鍵影格，但掉一包最多會失去整批資料。
預設範例內溫每批 5 筆，最早一筆約等 400 ms。此格式尚未核准為正式飛行協定。

## 新增的可逆壓縮實驗

開啟 AdaptiveTemperature，先走文字模式，再改為二進位。只有新接收端可解 E3。
舊接收端請保留 OFF 或 DELTA。三種新選項都要在 begin 後、發送前設定。

~~~cpp
Telemetry.setCompression(AUTO, 2000);  // 最長等候毫秒，主迴圈需 poll
Telemetry.setKeyframeInterval(16);     // 每批至多 16 筆
~~~

- PACKED_DELTA 以最少的共用位元數存各相鄰差值。
- DELTA_OF_DELTA 先存兩筆絕對值，再存相鄰差的變化；只有兩筆時使用一階。
- AUTO 比較 E2、E3 完整值、一階、二階的封包總長，等長優先保留 E2。
  不同批次獨立，每包都含完整起始值。AUTO 最小化這幾種格式的位元組數，
  沒有以延遲、能耗或丟包率為目標。限頻、組批等待和取樣精度仍由學生決定。

直接使用 TemperatureBatch 的同學可在空批次呼叫 batch.setPacking，
選 SateLink::Packing::First、Second、Auto 或 Legacy。
自訂 Difference 與 compress 參數適用於原 E2 路徑。新模式使用標準可逆預測器。
AUTO 比較基準為內建 Delta8；使用自訂差分時如要沿用原策略，請選 Legacy。

先算 16 筆固定間隔的等差數列需要幾個差值位元，改成帶雜訊再比較。
位元打包保存輸入的整數與毫秒間隔。浮點轉定點、選樣和未收到的封包不能由它復原。
實際感測器原始值與校正參數請另存，庫本身不執行 SD 寫入。

## 0.6 多感測器實驗

先手寫原本的文字欄位，標記時間和單位，預測哪些欄位適合一階或二階。
再開啟 MultiSensor 範例，比較 OFF、PACKED_DELTA、DELTA_OF_DELTA、AUTO。
E4 的 OFF 仍會組批，DELTA 與 PACKED_DELTA 都選一階。舊溫度 API 保持原樣。

~~~cpp
uint32_t seq = 0;
SateLink::SensorStream<SateLink::Pressure, 8> baro(17, 1, seq, 4, AUTO, 2000);
~~~

參數依序為來源、任務、共用序號、整數 Hz、策略、批次逾時毫秒。
同一任務的所有通道共用序號，溫度可用 TemperatureBatch 傳入同一變數。
每圈讀取一次 millis()，在 baro.due(t) 為真時取得新讀值並另存原始檔，
再呼叫 baro.add(Serial, t, {pa})。自訂取樣可略過 due，add 不會再限頻。
有效頻率 1–1000 Hz，逾時呼叫只取當前一筆。每圈呼叫 baro.poll(Serial, t)，
結束呼叫 baro.flush(Serial)。實飛應檢查回傳值，短寫時停止新增並核對原始檔，
flush 失敗會保留批次。缺測傳 flags=4，佔位值不可當有效觀測。
用小批次降低延遲與 SRAM 需求，Uno 不宜把所有通道同時開到 24 筆。
範例只產生合成值，沒有操作實體感測器。E4 需要新版接收端。

## 0.7 飛行端錄存與優先傳送

AdaptiveRadio 是選修範例，使用 Mega 2560、Arduino SD 1.3.0、CS 10、
Serial1 115200。僅用合成讀值，請先核對接線。用空白任務卡，
若已有 RAW.BIN 或寫入報錯會亮燈停機。請先保存既有資料。
每秒 flush 不保證突然斷電時最後一段落盤。實飛需另驗卡片延遲、供電及重啟策略。

1. 先用原教材手寫文字格式與取樣流程，保留時間、來源、單位及品質。
2. 每次取得樣本先調用 raw.record，再傳給 SensorStream.add。
   raw.record 寫逐筆未壓縮 E4，可直接用地面站解碼。遇短寫會鎖住失敗狀態。
   舊 v1 可另開檔用 legacy 保存完整原封包。文字請另存原始位元組。
   另記任務 ID、來源、量程、校正及時鐘基準。採集前的量化或漏採無法復原。
3. 以 Downlink 作為各編碼器共用的輸出埠。每輪先更新 FlightState，
   呼叫 tick，再新增、poll 各通道，最後呼叫 send。在任務結束時 flush
   各通道並繼續 tick 和 send 到 pending 為零，最後同步關閉 SD。
   一個排程器限單一任務，所有下行封包都要經過它，避免序號重複。
4. 嘗試 Downlink<16,128> 的第三參數 false 切回 FIFO，預測哪種資料會受影響。
   bytesPerSecond 是可調的有效位元組預算，0 表示停傳。依電台量測或外部
   回報更新，沒有自動探測通道容量。只傳入編碼器產生的完整 v1 封包。
   128 是單包上限，較大批次請相應增加容量。檢查 omitted、expired、
   oversized、errors。write 成功只代表已處理排程請求，無接收確認。
5. observe 只餵可信的獨立海拔公分值，也可自行設定 phase。
   trigger(Chute, millis()) 和 trigger(Impact, millis()) 由學生的事件判定觸發。
   預設事件 15 秒。這些是課程示範閾值，未經飛行驗證。

## 0.8 事件補傳實驗

EventRecovery 使用 Mega 2560、SD 1.3.0、CS 10 和 Serial1，合成讀值。
使用空白任務卡，同時建立 RAW.BIN 與 EVENT.BIN。前者逐筆保存，後者把排程前
E4 批次以每筆 128 B 補零寫入，供延遲讀取。後者不是連續 v1 串流。
每秒同步，斷電、重啟恢復、SD 慢寫和實際射頻阻塞仍需驗證。
原 AdaptiveRadio、MultiSensor、溫度與教授文字練習不需修改。

- 先自行設定取樣與事件判定，呼叫 state.trigger(Chute, millis())，
  或交由示範高度閾值觸發疑似爆球。由 tick 記住事件，25 秒後排入補傳。
  回看最近 256 批，按批末時間篩選前 5 秒至後 19 秒，含末批緩衝。
  每個事件最多有 6 個視窗佇列中的一席。請記錄 skippedEvents、errors 及 good()。
- 先用固定預算比對。可在傳送前獨立設定 fec、redundancy、replay、repeatMotion。
  保護組中途不要改策略。額度足夠時可再傳一輪事件三軸，第一輪結束時的門檻
  為 480 B/s。離線補傳為盡力傳送，沒有逐包 ACK 或斷電續傳。
- 雙向鏈路才啟用頻寬估測。將範例 duplex 改為 true，地面站啟動時設定
  環境變數 SATELINK_FEEDBACK=1。這會使實體串列接收模式每兩秒向飛行端
  寫入一個 23 B 回報。兩端預設都關閉。不同裝置請設定唯一 flight ID。
  回報未提供身分認證，限受控實驗。失聯超過五秒會暫停補傳並降到 96 B/s 探測。
- 先用普通接收，再以地面站「任務檔案」的「重新拼接」核對。看時間軸上的
  來源、缺口和無效樣本，另下載合併 CSV 和重建 BIN。請同時保留原始 RX。

## 0.9 選擇性重傳實驗

EventRecovery 的 SATELINK_ARQ 預設 0。原課堂文字與單向實驗不需變更。
先用 0.8 主動補傳作對照，再嘗試雙向 ARQ。兩端都要開啟才會補傳。

1. 飛行端將範例的 SATELINK_ARQ 改成 1，或編譯時指定 -DSATELINK_ARQ=1。
   自訂程式在第一批前設 linkOut.selective=true，並讓 Serial1 收到的每個位元組
   進入 linkOut.feedback(byte,millis())。保留原本的 tick、send 及 RAW.BIN 寫入。
2. 地面站從 ground-station 目錄執行下列命令。只有選擇實體串列接收時
   才會寫回 E7 和 E9。請使用受控雙向實驗鏈路並核對不同任務的 flight ID。
   只有舊版速率回報時，請勿開啟飛行端 ARQ。
3. 在鏈路診斷查看待補批數與回報數。任務檔案中重新拼接可看時間軸及 CSV，
   via 欄的 arq 與 fec+arq 分別是選擇性重傳與經 XOR 修復的選擇性重傳。
4. 比較七個批次中缺第 2、5 批時的位圖（以第一批為 bit 0）。
   若第 2 批由 XOR 補回，重新計算仍要請求的位圖。保留原始取樣、時間、
   分批和事件判定練習，另評估回報、清單與等待時間的代價。

~~~sh
SATELINK_FEEDBACK=1 SATELINK_ARQ=1 python3 -B server.py
~~~

linkOut.arq.confirmed 是整頁已確認的批數，包含一開始就收到的批次。
requested 計第一次缺件數，retries 計再次傳送數，abandoned 是放棄頁數。
無反向通道時不猜測缺件，原始紀錄仍獨立保存。0.9 未實作跨重啟續傳。

## 0.10 定位保留額度與混合式重傳

EventRecovery 範例預設沿用單向教材。設定 SATELINK_HYBRID 為 1
或編譯加 -DSATELINK_HYBRID=1，自動啟用雙向回報、選擇性重傳與降級。
地面站依 0.9 同時開啟 SATELINK_ARQ 和 SATELINK_FEEDBACK。
先使用模擬器，請勿對未授權的無線電啟用發送。

~~~cpp
linkOut.enableHybrid(384, 32);
~~~

設定一次，在第一次 tick 前完成。第一參數是回報失效時事先量測的安全
下行預算（B/s，最小 96），第二參數是 GPS 的保留 B/s，最多占當前
預算一半。教室範例數值只適用合成情境。每個 tick 先存 GPS 額度，累積
上限 128 B，多餘歸還共用池。專用槽保留最新一個完整 GPS 框，若舊框未送完
又有新框到達，計入 gpsReplaced。若定位與其他資料共用一個封包，無法分割保證。
已開始的校驗組須先送出到期校驗。保障發送服務，不保證無線傳輸必達。
頻寬規劃時記得估計 GPS 最大封包、取樣週期和緩衝時間。

- linkOut.hybrid.fallback 表示目前單向模式。switches 和 recoveries
  記錄降級及恢復次數。blindFrames 計單向事件補傳嘗試數。
- 回報中斷時，GPS、一般排程和 SD 原始錄存都繼續。事件補傳用 EB，
  讀回索引後主動下傳，另可再傳事件運動資料。保留原始卡片供任務後查核。
- 回報恢復後重送清單，將先前收到的單向資料也納入缺件核對。
  地面站歷史 CSV 的 simplex、fec+simplex 為單向補傳與其校驗復原。
- 教學實驗可保持同一個原始取樣檔，依次遮斷速率回報、缺件回報及整條回傳鏈路，
  先預測序號缺口和完整率，再比較即時與重建檔。舊模式的設定與教材均保留。

定位副本在批末 1000 ms 內送出時才標記為快速副本。地面站只將比目前定位
更新的有效框交給即時顯示，同一筆不重複計入。時間限制以發送端時鐘計算，
不包含空中延遲；地面站仍會檢查定位品質。即時首包與副本應分開統計。

## 0.11 單向自適應冗餘

在 EventRecovery 將 SATELINK_ADAPTIVE 設成 1，或建立 RecoveryLink 後在首次 tick 前呼叫一次。
此選項包含 Hybrid。原本 SATELINK_HYBRID 和 SATELINK_ARQ 行為保留。

~~~cpp
linkOut.enableAdaptive(384, 32);
~~~

參數沿用單向安全預算與 GPS 額度，單位 B/s。回程失效時無法得知即時掉包率。
排程依事件佇列、預算和失聯前交付缺口調整。沒有回報時缺口初值為 10%。
單一事件且預算至少 320 B/s 時，第一次單向補傳從事件後 20 秒延至 55 秒，
讓現場傳輸和補傳錯開。短任務若可能在此之前結束，可保留 0.10 模式。

- 過期定位副本取消。一般定位副本優先間隔 250 ms，批末期限仍是 1 秒。
  事件補傳期間缺口低於 24% 時，優先副本至少相隔 6.5 秒。
- 非補傳期間，缺口低於 18% 時完成現有校驗組後暫停開新組，
  低於 24% 且預算足夠時少用約六分之一預算。補傳期間恢復原預算和校驗。
- 多事件或低預算時提前到原時點補傳，定位副本走一般排程。
  第一輪保留原事件範圍，第二輪只重送批末在事件前 5 秒到後 15.5 秒內的運動資料。
  RAW.BIN 不變，未送達的量測仍需回收原卡。
- 課堂可沿用原文字與二進位實驗，先手算同一批資料的傳輸成本，再對照模式 55 和 119
  的接收檔，分辨主動重送、校驗修復、接收重複和完全遺失。

## 0.12 單向事件噴泉碼

EventRecovery 中設 SATELINK_FOUNTAIN 為 1 即包含前述自適應模式。預設關閉。
自訂程式在全域配置一份編碼器，每個連線獨立使用，在首次 tick 前設定。

~~~cpp
SateLink::Fountain encoder;
// setup() 內
linkOut.enableFountain(encoder, 384, 32);
~~~

此模式需更新地面站才能解 EC。保留文字、二進位、原始 SD 與舊版各旗標。
回程失效時，將事件核心的有效加速度及角速度批次分組，傳原批次與不同的修復方程式。
其餘事件資料走 EB。每次 tick 最多讀一筆日誌，同時混合四列以節省 SD 讀取。
請保留足夠 RAM 與取樣時間，並使用新的飛行編號和空白日誌。

單一事件且安全速率至少 320 B/s 時，encoder.holdoffMs 從事件前五秒算起，
預設 60000，最短 25000。若預期長時間斷訊，可事先設定 90000，會晚 30 秒開始補傳。
失聯時無法得知真實斷訊長度。多事件或低速率仍優先提前傳送。
低缺口且非補傳時少用四分之一預算，補傳時保留快速定位副本。
缺口低於 18% 時由噴泉碼負責事件保護，不另開 E6 校驗組。

教學時先保留原文字組包與手動解析，再比較同一份事件的 EB 與 EC。
學生可移除幾筆原始批次，逐次加入修復框，觀察何時可解出原值及時間。
地面站歷史來源 systematic 代表直接取得，fountain 代表由方程式還原。

## 0.13 時間交錯與滑動視窗

在 EventRecovery 設 SATELINK_SLIDING 為 1 即可選用，預設關閉。舊版開關、
教授的文字組包與二進位練習均保留。需要新版地面站才能還原 ED 及精簡 GPS 副本。
自訂程式只需配置一份全域編碼器，連線和編碼器壽命相同。

~~~cpp
SateLink::SlidingFountain encoder;
// setup() 內，第一次 tick 前
linkOut.enableSliding(encoder, 384, 32);
~~~

單向回退時先按原順序傳事件核心的運動資料，再從 SD 跨時間選取每窗至多 16 筆，
四個修復列共讀一筆。下一個視窗部分重疊，第二輪再錯開起點。
每個區段最多 192 筆，超過容量另開區段。飛行端保存相對日誌索引與四列暫存，
不需要將整個事件載入 RAM。原始 SD 與歷史解碼分離。一般低缺口、非補傳期間
使用安全預算的約三分之二。斷訊資訊只由模擬通道使用。

教學延伸可以從同一段 Raw Log 遮掉連續的傳輸框，對照 EC 與 ED 還原出的時間軸。
請讓學生先圈出原始採樣時間、傳輸時間和缺件，再核對 systematic 與 fountain 來源。

## 0.14 分層噴泉碼與不等錯誤保護

在 EventRecovery 將 SATELINK_LAYERED 設為 1 即可。預設關閉，舊模式的設定及
課堂實驗不變。若多個旗標同時開啟，優先使用分層模式。需新版接收端才能重建 EE。
自訂程式在全域保留一個編碼器，首次 tick 前設定一次。

~~~cpp
SateLink::LayeredFountain encoder;
// setup() 中
linkOut.enableLayered(encoder, 384, 32);
~~~

單向回退時，從 SD 補傳運動資料，每八筆加入局部修復。事件觸發附近的小組另有
額外修復列，最後跨時間修復剩餘缺件。一般設定每組 2 列、重點組另加 12 列，
跨組窗再加 4 列。低預算或多事件排隊時減少局部與重點層的列數。
觸發後 15 秒內的 GPS 批次在預算與期限許可下可多送一次快速副本。
科學原始記錄與補傳分開，修復不足仍然保留缺口。

單一事件、預算至少 320 B/s 時，預設從事件前五秒開始等 80 秒，
比滑動模式多 20 秒。這是事先選擇的時間間隔，不會由飛行端猜測何時復訊。
任務剩餘時間短可在 setup() 內以 encoder.holdoffMs = 60000UL 改回原間隔。
額外等待可能錯過飛行末段，實飛前仍需確認供電與落地後的發送時間。

課堂延伸可依序移除局部、重點及跨組修復封包，先預測哪些採樣區段可恢復，
再比對 CSV 的原始時間與來源。使用相同輸入比較三秒核心和二十秒完整事件，
避免只看最重要的三秒就宣稱整段沒有遺失。

### 0.15 漸進式事件傳輸（Mega，選用）

在 EventRecovery 開頭設定 #define SATELINK_PROGRESSIVE 1，其他模式保持關閉。
沿用文字與 E4 練習，不更動取樣器或 SD 原始批次。反向失效時先送事件標記和
每秒各一批加速度、角速度，再送核心和其餘批次，並穿插延遲修復列。
這是有限視窗的 Anytime Coding 實驗，不保證任意時刻完整或特定錯誤指數。
一秒內可能只收到部分樣本，不能以觀測極值代替真正峰值。
請用新版地面站重新拼接並下載事件輪廓 CSV。比較不同截點的有效筆數與
原始時間軸，討論哪些科學問題仍能回答。若預期長時間遮蔽後可復訊，
可保留 SATELINK_LAYERED 模式。兩種模式皆須另驗證 SD 延遲與實機供電。
