# 飛行端二進位資料格式草案 v1

> 狀態：設計草案，尚未核准、已實作部分地面解碼、尚未用 Teensy 或 E220 驗證。這份文件先固定資料路徑的討論基線；硬體量程、RF MTU 和任務頻率確認後才形成正式協定。

## 設計原則

- 同一套感測資料採集與記錄流程不依賴地面站選型。SD 保存完整研究資料；RF 是獨立排程的遙測副本。
- 二進位格式表示原始數值與明確時間、品質，不把 JSON 文字送上飛行鏈路。地面端解碼後轉成 [`telemetry.schema.json`](telemetry.schema.json) 的共同事件；校正/座標轉換以版本化設定處理，原始樣本保留。
- 第一版先採定點欄位、分型批次、序號與 CRC。先量出真實負載，再評估差分/變長編碼；不一開始加上難以從掉包恢復的狀態式壓縮。
- 感測器讀取失敗是品質/狀態，不以 0 代替缺值。每種感測器按自己的轉換週期與研究需要排程。

## 一般 Frame

多位元組整數採 little-endian。SD 檔案由連續 Frame 組成，可用 Sync 搜尋並以長度和 CRC 跳過損壞資料。

| 欄位 | 大小 | 說明 |
| --- | ---: | --- |
| Sync | 2 B | 固定 `0x53 0x4C`（ASCII `SL`） |
| `format_version` | 1 B | 初稿為 `1`；不相容變更需升版 |
| `frame_type` | 1 B | 下表的 frame 類型 |
| `flags` | 1 B | frame 層級品質旗標；bit 0 valid、bit 1 partial、bit 2 error，其餘保留為 0 |
| `flight_id` | 4 B | 本次任務識別碼，uint32；完整人類可讀任務名稱放在 manifest |
| `sequence` | 4 B | 每個輸出流各自遞增的 frame 序號，uint32 回繞；用於辨認傳送後缺包/重複。SD log 與 RF publisher 使用各自序號；RF 選擇性降頻不製造假掉包，真正佇列/傳送失敗另記計數 |
| `uptime_ms` | 4 B | Teensy 單調時鐘毫秒值，uint32 回繞約 49.7 天；批次 frame 記第一筆樣本時間，其餘以 `delta_ms` 計算；不依賴 GNSS UTC |
| `payload_length` | 2 B | payload 位元組數；v1 上限草案 1024 B，並非 E220 的可用 RF MTU |
| `payload` | 0–1024 B | 依 `frame_type` 解碼 |
| CRC-16 | 2 B | CRC-16/CCITT-FALSE，小位元組序保存；涵蓋 `format_version` 至 payload，不含 Sync 和 CRC；poly `0x1021`、init `0xFFFF`、xorout `0x0000` |

一般 frame 的固定開銷為 21 B。Frame 可保存到 SD；送 RF 前必須依 E220 實際限制調小批次。若單一樣本 frame 仍大於實測 MTU，需另外定義有 frame ID/片序的 link-fragment 層，不能假設接收端會重組。不要把 1024 B 的 SD 上限當作無線封包大小。重啟後 sequence 從新 `SESSION` 起始，接收端以 session/uptime 區分 reboot；正式重啟識別欄位待實作前核定。

## Frame 類型與欄位表示

| Type | 名稱 | payload 草案 |
| ---: | --- | --- |
| `0x01` | `SESSION` | 任務/開機識別、飛行端韌體版、感測器組態與校正設定版本。設定表另存 manifest；不在每筆樣本重複文字欄位。 |
| `0x10` | `LIGHT_BATCH` | `count:u8`，接著每筆 `[sensor_id:u8, delta_ms:u16, quality:u8, R:u16, G:u16, B:u16, Clear:u16]`。TCS34725 原始計數保留；品質 bit 0 valid、bit 1 saturated，其餘保留。五面一批為 `1 + 5×12 = 61 B`，Frame 共 82 B。 |
| `0x20` | `GNSS` | `[UTC epoch seconds:u32, latitude_deg_e7:i32, longitude_deg_e7:i32, altitude_cm:i32, fix_quality:u8, satellites:u8, HDOP_centi:u16]`，共 20 B。UTC 尚無效時由品質旗標表示、UTC 欄填 0；fix 無效不得把座標當有效值。高度沿用 GGA MSL 基準並在設定/欄位中標明。 |
| `0x21` | `HUMIDITY` | `[sensor_id:u8, relative_humidity_centi_pct:u16]`；例如 38.25% 存 3825。SHT31 附帶溫度丟棄。 |
| `0x22` | `PRESSURE` | `[sensor_id:u8, pressure_pa:u32]`；可選 D1/D2 原始值是否併入 SD 樣本待定。 |
| `0x23` | `TEMPERATURE` | `[sensor_id:u8, temperature_centi_c:i16]`；例如 -5.25°C 存 -525。sensor ID 綁定 Tin、Tout、散熱片 ROM ID 的組態表。 |
| `0x30` | `IMU_RAW_BATCH` | `count:u8`，接著每筆 `[source_id:u8, delta_ms:u16, accel xyz:i16×3, gyro xyz:i16×3, mag xyz:i24×3]`；原始讀值及實際量程/比例放在 session manifest，磁力計位寬以型號和驅動讀值核對。 |
| `0x31` | `ATTITUDE_BATCH` | `[count:u8, ahrs_mode:u8]`，接著每筆 `[delta_ms:u16, quaternion w/x/y/z:i16×4]`，Q14 暫定；`ahrs_mode` 為 0 invalid、1 6D、2 9D，模式改變時另開 batch。座標系、正負方向和量化精度需在實裝前核准。 |
| `0x40` | `POWER_BATCH` | `count:u8`，接著每筆 `[channel_id:u8, delta_ms:u16, raw_adc:u16]`；通道到電池/電源軌/太陽能板的對照及 ADC 校正放在 manifest。確認 EPS 來源和校正後，才新增工程單位值。 |
| `0x7E` | `HEALTH` | 感測器錯誤、SD 狀態、佇列深度/高水位、丟棄計數、RF 傳送狀態等摘要；具體位元欄位待程式設計時定稿。 |

固定點欄位的 scale 和 sensor ID 對照需由 `SESSION`/飛行 manifest 描述，讓解碼器可還原單位與測點。五顆光感 ID 固定對應頂面、底面、三個側面；太陽能板那個側面沒有 TCS34725。

目前可先提議的 sensor ID 對照：`0x01` 頂面 TCS、`0x02` 底面 TCS、`0x03–0x05` 側面 A–C TCS；`0x10` SHT31 RH、`0x11` MS5611、`0x12–0x14` 三個 DS18B20（Tin/Tout/散熱片，實際 ROM 對照入 manifest）、`0x20` LS2003E-G、`0x30` ISM330DHCX、`0x31` MMC5983MA。EPS `channel_id` 依官方 EPS 接線/ADC 表核對後再編號。IDs 是草案，安裝面向/匯流排確認後才凍結。

## 分頻採集與保存流程

```text
每個感測器的獨立排程/驅動
  → 帶 sample uptime、sensor ID、原始值、validity 的樣本
  → 依 frame type 短時間成批（樣本時間用 delta 保留）
  → 編碼 + CRC + sequence
  ├─ SD append-only 記錄：完整樣本優先
  └─ RF TX queue：按研究優先級、頻率和實測鏈路預算取樣/合批
       → 二進位 encoder → 地面端 decoder → canonical JSON events
```

採集/處理模組規劃：

1. **排程器：** `micros()`/單調時間做 deadline，不用 `delay()` 串行等待所有感測器；每種感測器獨立設定 rate。支援「開始轉換、稍後讀取」的感測器時，避免阻塞 I²C 與 IMU 讀取。
2. **感測器 adapter：** 每筆輸出原始值、取得時間、sensor ID、有效/錯誤狀態；忽略 SHT31 溫度；TCS 記錄 RGBC、積分時間/gain 設定引用和飽和狀態。
3. **時間/品質處理：** GNSS UTC 有效時保留 UTC；所有樣本仍帶 uptime。讀取錯誤、無 fix、飽和和過期各自標記，不補造值。樣本量測時間定義（轉換開始/完成/曝光中心）需依感測器確認並固定。
4. **物理量/衍生處理：** 保留研究需要的原始計數；依版本化係數把 ADC/感測器計數轉為有單位工程值。衍生的相對 RGB、跨面差、溫差、氣壓高度或姿態座標轉換須標成派生結果，不能覆寫原值；TCS counts 不直接宣稱絕對光照度。
5. **組批/編碼：** 同類型樣本在有限時間窗內批次編碼，保留每筆 `delta_ms` 和品質；不能跨過 buffer/RF 封包上限。初期不用無狀態資訊不足的差分壓縮。
6. **SD writer：** 固定容量 ring buffer，短批次 append；記錄 queue high-water、最大寫入延遲、寫入失敗和 drop 計數。資料格式需允許掃描/復原至最後一筆 CRC 正確 frame。卡滿/拔卡/掉電處置需決定；不能默默覆蓋主要研究記錄。
7. **RF scheduler：** 與 SD writer 分離，不因 RF 堵塞停止 sensor acquisition/SD；依研究優先序、佇列和實測吞吐選資料/摘要。哪些高頻姿態或光感值若不即時送達就無法恢復，需先在 Mini-MDR 定義；不可只留 SD 並假設飛行後一定取回。

建議先把程式責任拆成可替換模組，感測器 library 和檔案/無線硬體只放在 adapter 邊界：

| 模組 | 輸入 → 輸出 | 必要行為 |
| --- | --- | --- |
| `SensorAdapter` | I²C/UART/SPI/ADC → 原始 sample | 每個感測器獨立 driver/ID；匯流排錯誤回傳狀態，不在 adapter 內等待別的感測器。TCA9548A 選通道及 I²C 交易時間要列入排程/量測。 |
| `Sampler` | 單調時鐘 + 每源頻率 → 到期讀取工作 | 以 deadline 排程、到期補跑規則明確；可支援轉換啟動與完成讀取分離，避免 `delay()`。 |
| `Normalizer` | 原始 sample → 同單位 typed sample | 做可逆或有版本係數的單位換算；保存原值/係數版本，設定 `valid/partial/error/no_fix/saturated`；不把失敗轉 0。 |
| `Batcher` | typed samples → type-specific frame | 有界時間窗和有界長度，批內保留各樣本 delta；時間窗滿、queue 滿或遇到事件時立即 flush。 |
| `SdLogWriter` | frames → SD | append-only、ring buffer、write latency/high-water/drop/error 計數；SD 故障不得卡住採集主迴圈。 |
| `RadioPublisher` | frames/研究優先級 → RF queue → transmitter adapter | 可降頻/選欄位但保留原 sample 時間/sequence；RF 背壓不阻塞 SD。Profile 只換 encoder/decoder，不改 sensor 語意。 |
| `HealthReporter` | 各模組計數器 → `HEALTH` frame | 報告感測器失敗、SD 空間/錯誤、ring-buffer 水位、RF queued/sent/drop 等，使缺資料原因可追查。 |

初始採樣頻率沿用[飛行任務數據盤點](../knowledge/data-inventory.md)的候選值：IMU 原始擷取可先看官方 104 Hz 設定，EPS 約 10 Hz、GNSS 約 1 Hz、濕度/壓力/三個溫度先約 1 Hz；TCS 由 1 Hz 資料流檢查起步再提高至最高可信率。這些是規劃值，須實測確認。**採集率、SD 保存率和 RF 傳送率是三種獨立設定**，不可因無線頻寬低就少採/少存研究樣本。

## 待確認後才能凍結的決策

- E220 實際 air rate、UART 資料/封包上限、透明傳輸分段、空中佔用和下行排程。
- 自建接收器的放飛規範與實測；這些不應阻擋 SD 本機二進位記錄與採集架構設計。
- IMU driver 的原始輸出位寬/scale、磁力計 ODR、AHRS quaternion 慣例與校正設定。
- GNSS UTC epoch/date/無效 fix 表示、高度基準，以及 GGA 源時鐘/收樣時間。
- EPS ADC 實際通道、量程和校正；三顆 DS18B20 ROM ID；光感增益、積分時間和合格頻率。
- SD 檔案命名/flight ID、ring buffer 容量、低空/高頻 burst 的最壞負載、卡滿和重啟策略。
- binary frame sequence 與 JSON Schema 每筆 event `sequence` 的對應方式；需分清 SD 記錄完整性、RF 丟包和 RF 選擇性降頻，並確認是否在共同 schema 加 `frame_sequence`/`sample_sequence`。
- 光感/姿態/必要電力的 RF 傳送最低頻率、Clear 是否下傳、丟包後重同步/keyframe 或請求補傳能力。

## 實作順序與驗收證據

- [ ] 先核准欄位、尺度、sensor ID、CRC 與 record/frame 邊界；保留版本升級方式。
- [ ] 在一般電腦建立純 C++ 編解碼核心（不依賴 Teensy/SD/E220 函式庫），以定值向量核對 endian、scale、CRC、壞長度/壞 CRC 和錯誤重同步。
- [ ] 加入 mock sensor adapter、各自排程器、佇列和模擬 SD writer；記錄同速/異速事件及 sensor error 情境。
- [ ] Teensy 端接上 sensor driver 後，對照原始讀值、時間戳、SD decode 回讀；量 I²C 阻塞、漏樣本、SD 最大寫入延遲和 buffer 高水位。
- [ ] 比較二進位本機記錄與 canonical JSON event round-trip；不把二進位 bytes 誤當 JSON 或假設 RF 接收端已就緒。
- [ ] 取得 E220/地面站核准和真實 MTU 後再設定 TX frame batching、頻率/優先序，量有效吞吐、丟包、airtime 與 backlog。
- [ ] 最後用全感測器最壞負載驗證不阻塞採集、主要科學資料可送達或有已批准的取回/保存路徑，並將證據連回需求/Test ID。

## 教師實驗 E2 溫度批次

格式只在教師版實驗，既有 0x23 不變。沿用 v1 外框與 CRC，
flags=1，uptime_ms 為批內最後讀值時刻。每批自帶關鍵值，不跨包引用。

| 順序 | 小端欄位 |
| --- | --- |
| 固定部分 | sensor_id u8、count u8、mode u8、首個絕對溫度 i16 |
| 後續 count−1 筆 | 相對上一筆的間隔 u16 毫秒，再接一個溫度欄位 |
| mode 0 | 每筆溫度 i16，單位百分之一度 |
| mode 1 | 相對上一筆的有號差 i8，單位百分之一度 |

接受 18–20 號感測器，2–32 筆，總跨度最多 65535 ms。逐步累加不得超出 i16。
任一差超界改用模式 0，沒有截斷。首筆時間以最後時刻減去所有間隔並按 uint32 回繞。
單筆走 0x23。讀值無效先結束現有批次，再單獨以 0x23 及 flags=4 送出。
每個 frame 只用一個下行序號，缺包數不可直接視為缺樣數。
N 筆總長為 26 + (N−1) × (4−mode) bytes。尚待核對電台 MTU 與最大排隊延遲。

## 教師實驗 E3 可逆溫度批次

此為新增的下行類型。舊接收端可繼續使用 0x23 或 0xE2；
早期接收端不會自動辨識 0xE3。外框、CRC、每個 frame 的序號和批末時間沿用 v1。
批次內均為有效樣本，flags=1。缺測先結束前一包，另以 0x23 的錯誤旗標記錄。
批次可以獨立解碼，無跨包預測狀態。

| payload 起點 | 欄位與限制 |
| --- | --- |
| 0 | 感測器 ID u8，18–20 |
| 1 | 筆數 N u8，2–32 |
| 2 | 模式 u8，0 完整值、1 一階、2 二階 |
| 3 | 時間位寬 T u8，0–16 |
| 4 | 數值位寬 W u8，模式 0 固定 16，模式 1 為 0–17，模式 2 為 0–18 |
| 5 | 相鄰時間差的最小值 u16 毫秒 |
| 7 | 首筆 i16，單位 0.01°C |
| 9 | 僅模式 2 再存第二筆 i16，N 至少 3 |
| 9 或 11 | 時間差餘量、數值碼連續打包，低位先，尾端補零至完整 byte |

1. 每個相鄰時間差減去最小值，餘量以 T bits 記錄，共 N−1 個。
   固定間隔只需最小值。總跨度不得超過 65535 ms，以批末時間倒推起點，按 uint32 回繞。
2. 模式 0 存後續完整有號值的二補數。模式 1 存相鄰差，模式 2 存相鄰差的差。
   預測只依取樣順序，時間不等距時仍可精確還原，差值不等於物理速度。
3. 差值以 32 位整數計算。非負 d 映為 2d，負 d 映為 −2d−1。
   每包取能容納最大映射碼的最小固定位寬。全零時 W=0，解碼依筆數補零。
4. 令 S 為完整起始值筆數（模式 2 為 2，其他為 1），整包長度為
   21 + 7 + 2S + ceil(((N−1)T + (N−S)W)/8) bytes。
   AUTO 與內建 E2 比較完整長度，同長依 E2、模式 0、1、2 優先。
   不保證耗時最短。強制一階或二階可能較大，二階遇兩筆時改一階。
5. 接收端先核 CRC，再檢查長度、界限、補零、時間跨度和逐筆 i16 範圍。
   任一不合格拒絕整批。原始 RX 仍保存。丟包後的下一個有效批次可獨立還原。

## 0xE4 多速率獨立欄位批次

沿用 v1 CRC、任務與共用序號，uptime_ms 為末筆。品質改變即分批。
payload 前三個 u8 為類別、來源 ID、筆數（1–24）。先存時間偏移 u16 欄，
再依下表由左至右逐欄存放。首筆偏移為零，偏移非遞減，從末筆反推，
時間依 u32 回繞。單包可獨立解碼。

| 類別 | 欄位（亦為 E4 CSV 的 v1 至 v7） |
| --- | --- |
| 1 | 同 0x20 的 UTC、緯度、經度、MSL 高度、定位品質、衛星數、HDOP |
| 2 | 獨立 MSL 高度 cm i32，來源與校正另記 |
| 3 | 氣壓 Pa u32 |
| 4 | 加速度原始 XYZ 各 i16 |
| 5 | 陀螺儀原始 XYZ 各 i16 |

每欄首位元組高兩位是階數 0、1、2，低六位為位寬。
0 用原始位寬逐筆傳送。其餘先存等於階數的原寬種子，
後續依階數取差分，以模 2^32 運算、有號 ZigZag 編碼，
共用位寬可為零且必須小於原寬。每欄低位先行，尾端補零到位元組。
AUTO 逐欄比較總位元數，包含種子，等長偏好較低階。舊格式不變。
監視器採末筆，定位 CSV 展開所有定位，E4 逐筆 CSV 保留原始整數及品質。
BalloonReceiver GGA 相容輸出只採每批末筆再依設定間隔縮減。

## 0.7 優先傳送與錄存

沿用 v1 及 E4。RAW.BIN 為每筆獨立 E4 OFF，使用獨立的原始序號。
空中序號依實際傳送順序重編並重算 CRC，飛行 ID、時間、flags 及 payload 不變。
每個通道依序傳輸，不同通道可能交錯，分析請按來源及採樣時間對齊。
地面站序號缺口只反映已編傳送序號後的遺失，無法得知排程器未選送的樣本。
未送統計留在飛行端，回收後須與原始紀錄核對。無新增強制性欄位。

## 0.8 事件回補和單包抹除碼

v1 外框不變。保護模式的即時訊息保持舊 payload，外層共用空中序號，
單筆原始框至多 128 B。下列新框 flags=1，外層時間為傳送或回報時刻，
不是補回的科學樣本時間。關閉保護時仍可直接使用舊 Downlink。

- 0xE5。首位元組 1 代表重要副本，2 代表 E4 事件錄存。其後是一個完整
  v1 框含原 CRC。副本使用原下傳序號，補傳採記錄時的編碼器序號，
  不可用它推斷無線漏包。只接受同任務且非巢狀的有效內容。
- 0xE6。首位元組 6，其後為前六個連續空中序號完整資料框的逐位元 XOR，
  含 E5，短者尾端補零。第七框為校驗本身。缺一時 XOR 復原，按內部長度截短，
  核對補零、序號、任務、CRC。兩個以上缺失不猜測。尾端不足一組不送校驗。
  發送前序號與 CRC 都已重算。序號以 u32 回繞。
- 0xE7。反向獨立序號，payload 為 u16 little-endian 有效接收 B/s，
  計算通過 CRC 的完整空中框，含保護開銷。每兩秒回報，傳送端依最近四次
  回報峰值平滑調整，週期性提速試探。非實體頻寬的直接測量。
  單向使用不需此框。

地面站重建時先按任務與序號驗證，再拆副本。相同任務、類型、批末時間、
品質與完整 payload 視為同一批，以直接接收優先。不插值，不合併不同值。
時間軸將 E4 展成逐筆，原始 ms 保留，relative_ms 相對該任務第一個 E4 樣本，
跨回繞依序差處理，同一任務跨度需小於 2^31 ms。任務重啟必須換 ID。
重建 BIN 按批末時刻重排序並重編序號，可供舊格式回放。原始檔與時間軸 CSV
分別保留原始證據與復原來源。即時表、原逐筆 CSV 及舊匯出不回填歷史。

## 0.9 Selective Repeat ARQ

選用雙向模式，沿用 v1 小端外框、CRC、獨立原始錄存與 E6 校驗。只有 E4
批次進入事件選擇性重傳。E5 重要副本仍可另行啟用，不受缺件位圖控制。
0.8 模式不送下列新框。任務期間不可切換協定，重啟請更換任務 ID。

- E8 下行清單。flags=1，時間為傳送時刻。payload 為 count:u8（1 至 20）、
  page:u32、窗口起始毫秒:u32，再接 count 組時間差:u16、類別:u8、
  來源:u8、比對碼:u16。比對碼為 E4 payload 後接 flags 的
  CRC-16/CCITT-FALSE。與任務 ID、批末時間、類別和來源一併核對。
  依批末時間篩選 0 至 24000 ms，時間加法依 u32 回繞。
  E8 最長 150 B，參與 E6 校驗。只在清單中出現的批次才可要求補傳。
- E9 反向回報。flags=1，獨立回報序號，payload 為 page:u32、missing:u32。
  bit 0 對應第一批，1 表示缺件，0 表示確認。高於 count 的位元必須為零。
  全零確認整頁。發送端只接受本任務、已公告且仍在等待的頁面。
  同頁拒絕重複或過期序號，已確認位元不可重新開啟。
- EA 歷史重傳。沿用原 E4 的 flags、批末毫秒與完整 payload，使用新空中序號
  並重算外框 CRC。地面站只加入歷史與確認狀態，依原始時間去重排序。
  不把它當作當前觀測。重建 BIN 還原 E4，排除控制框。

飛行端同時維持兩頁，未回報的頁面隔 4 秒再公告，最多 12 次。
每個位元每次缺件回報最多送一次，重試間隔至少 1800 ms，頁面達 90 次回報仍有
缺件就放棄並計數。SD 讀取只取已要求的資料槽，建立清單時另需掃描索引。
地面站收到清單後核對直接接收、重要副本、歷史重傳及 FEC 還原，
完整立即確認，缺件變更間隔至少 1.5 秒，未變則 2 秒。單頁回報最長 180 秒。
反向訊息會延遲或遺失，因此仍可能收到已在途中或重新請求的副本。
保留最近 32768 個觀測鍵、128 個空中框及 16 頁待回報清單。
同來源同毫秒的不同資料有短比對碼碰撞風險，請保持同通道批末時間唯一。
回報沒有身分認證，限受控雙向測試；無回報時保留 SD，不能保證補齊。

## 0.10 可選 Hybrid ARQ

EventRecovery 設定 SATELINK_HYBRID=1。舊文字、E4、固定六框校驗及
0.9 Selective Repeat 仍可獨立使用。新模式需新版接收端，沿用既有外框和 CRC。

- E6 對前面 6、10 或 12 個資料框做一次 XOR，組界才變更長度。
  以 E7 回報的有效速率和送出量估算交付缺口，平滑後低於 18% 用 12，
  18% 至未滿 30% 用 10，其餘用 6。先校驗復原再用 E9 回報缺件。
  缺口低於 12%、12% 至未滿 24%、其餘三檔依序等待 2200、1600、1100 ms，
  上限 4、7、10 次。這是封包層 Type I，沒有軟位元合併。
- E5 標記 3 內含原定位框。外框送出時間距採樣批末最多 1000 ms。
  檢核內外框及旗標後，只接受更新的批次進入即時顯示，無號時間差須大於 0
  且小於半個 32 位元週期。保留無定位狀態。歷史來源 gps_copy。
- E7 有效正值中斷超過 5 秒，或有待確認的頁面而 E9 停滯超過 12 秒，
  自動採預設單向速率及 12 框校驗。EB 使用新序號，保留原 E4 旗標、
  時間及內容，只進歷史，來源 simplex 或 fec+simplex。
  E9 停滯時保留清單探測，需有效確認解除停滯。收到兩次相隔不超過
  5 秒的正速率回報且停滯已解除後恢復雙向，重新核對缺件。
