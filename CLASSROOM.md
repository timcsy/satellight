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

### 用課堂 Unit J 接到任務站

保留原本的感測、組字串與無線設定。先完成練習中的待填處，再把送出那一行換掉。

```cpp
#include <SateLink.h>
#define BINARY_MODE 0

// setup() 裡，放在 initRF() 之後
Telemetry.begin(RF_UART, BINARY_MODE);

// loop() 裡，每輪執行
Telemetry.poll();
// 在原來 RF_UART.println(latest) 的位置送出，latest 本身不含換行
Telemetry.println(latest);
```

停送前呼叫 Telemetry.flush() 排空批次。Serial 的除錯輸出可照舊。
若直接測 USB，改綁 Serial，同一埠不要混入其他輸出。

開 Satellight/index.html，選地面接收板的埠，依電台設定速率。
旗標 0 選「BalloonReceiver 原生文字」，改成 1 重新上傳後選「SateLink 二進位」。
在 Message → 接收原文核對行尾、名稱與欄位。未知格式保留原文，不自行推測座標。
二進位可「下載課堂原文」，另存 RX 才能保留實際收到的封包。

### 選用多行合併

同一輪要印出多行 ADC 或 IMU 時，可在 Telemetry.begin 後呼叫一次
`Telemetry.groupLines();`。每輪印完立即呼叫 `Telemetry.poll();`，放在 delay 前。
只合併同一毫秒開始的普通文字行，沿用第一行開始寫入時的時間。
停機前呼叫 `Telemetry.flush();`。若遺失一個封包，裡面所有行都會遺失。
即時回應與重要事件建議維持預設逐行送出。文字模式照常輸出。

### 一個開關測試自訂格式

在原有通訊埠初始化後綁定一次。只需修改 BINARY_MODE，地面站選擇對應的接收模式。
以下是放入原程式各位置的片段，保留原本感測器的讀取與校正。

```cpp
#include <SateLink.h>
#define BINARY_MODE 1

// setup() 內，初始化電台後
Telemetry.begin(RF_UART, BINARY_MODE);
Telemetry.groupLines();  // 多行同一輪量測可選用，單行不需要

// loop() 內，讀完感測器後
Telemetry.print("Temperature: ");
Telemetry.print(temperature, 2);
Telemetry.println(" C");
Telemetry.printf("AX:%.3f\tAY:%.3f\tAZ:%.3f\n", ax, ay, az);
Telemetry.poll();  // 放在 delay 前
```

停送前呼叫 Telemetry.flush()。短訊息、首次出現或不合算的格式可能直接傳原文。
重複的數值格式可自動切換到 Schema，地面站按原本的精度、空白與行尾還原。
請使用同包的新版地面站。接舊版時在 include 前加 `#define SATELINK_INFER_LINES 0`。
沒有收到格式時請保留原始 RX 等待重播，缺包不可補零。
