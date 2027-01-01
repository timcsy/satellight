# 教師研究索引與設計決策

本次分離基準為 satellight 的 teacher/backup，提交 2e0c984b7933cd0f5ad210f6304ab1fb761919c7。
[計畫](knowledge/plan.md)、[歷次決策與失敗](knowledge/project-log.md)、[課程](knowledge/telemetry-teaching.md)、
[版本紀錄](satellight-commits.txt) 和 [歷史協定](protocol/binary-format.md) 均為分離時快照。
既有相對連結和命令沿用原專案配置。research-2e0c984.zip 封存原飛行端及舊實驗程式，
包含當年的 Python 參考實作，僅供追溯。新站不讀取這些檔案。未封存外部教材、舊站地圖或原版 EXE。
releases 內含現有 0.3–0.15 的 13 個 Arduino 版本、11 組模擬封存與 4 份早期量測紀錄。
在該目錄以 shasum -a 256 -c SHA256SUMS 驗證。歷史封存請勿直接提供學生。

## 從實驗留下的判斷

|問題|保留的做法|何時才增加複雜度|
|---|---|---|
|無線傳輸太大|先分批，再在批內自選差分與位寬|[0.6](knowledge/multisensor-results.md) 在同一模擬輸入下相對逐筆少 72.47%，相對同批無壓縮少 29.13%。先區分組批和壓縮的效果。|
|學生能否看懂資料|先手寫文字，再用相同量測切換二進位|[溫度壓縮](knowledge/compression-results.md) 的無損起點是量化後整數，無法從封包找回未採樣或量化前的資訊。|
|定位和事件搶頻寬|分開量測即時性、覆蓋率和完整率|[排程](knowledge/downlink-results.md) 與 [回補](knowledge/recovery-results.md) 皆依任務時限判斷。不因媒體編碼可以丟細節，就丟棄機上原始量測。|
|反向通道可用|只補已知缺口|[Selective Repeat](knowledge/arq-results.md)、[Hybrid](knowledge/hybrid-results.md) 依賴回報，無回報時別把持續重試當可靠性。|
|反向失效|先有安全速率和優先權，再評估額外修復列|[單向冗餘](knowledge/adaptive-simplex.md)、[噴泉碼](knowledge/fountain-results.md) 和 [滑動窗](knowledge/sliding-results.md) 顯示傳輸成本與完整率不一定同時改善。|
|可能永久失聯|先保住事件輪廓|[0.15](knowledge/progressive-results.md) 的 100 組配對中，輪廓達標率 45% → 93%，但臨時長遮蔽後完整率 60.30% → 45.33%。若預期復訊，保留 [0.14 分層](knowledge/layered-results.md)。|

**減法原則**　只將跨任務成立的規則放入共用介面。預設保留原始時間、來源、品質、
批次壓縮與可驗證解碼。舊傳輸策略保留作實驗對照。選單收斂不代表額外節省運算或 SRAM。
地面站不替學生決定單位或校正，也不從稀疏資料猜峰值。

## 0.16 分離驗證

- [建置及互通結果](verification/build.txt)。tests/data/reference.txt 的每列為檔名、E4 樣本數、
  舊站噴泉碼解出批次數、FEC 修復包數及 SHA-256。舊版取 recovery.timeline，
  逐筆串接 flight、ms、channel、source、flags、所有值，以十進位和逗號分隔，
  按字串排序，以 LF 結尾。比對保留重數，不以雜湊驗證排序。
- 6 個輸入共 38,224 筆 E4（各截點含重疊資料）。全數吻合舊基準，
  本機與 Wasm 的完整 CSV 包含順序逐位元組一致。額外測試 CRC 損毀、
  C++ 自訂通道、整數極值、品質轉換及毫秒回繞。不代表所有舊版功能已移植。
- [Chrome 離線測試](verification/chrome.txt) 包含桌機、窄螢幕、分段模擬序列埠、
  文字 NA、事件輪廓、定位與原始檔回存。[編譯](verification/arduino.txt) 涵蓋
  12 個範例雙模式、7 個進階選項及課堂包 3 個範例。已修正 Signal.h 與系統同名問題。
- 本次未重新跑歷代模擬矩陣。現有 CI 為新專案配置，未在 GitHub 執行。
  待實測 USB/E220、SD 與長時間連線。歷史模擬不代表學生實飛表現。

## 0.17 任務模組

[移植驗收與限制](port-0.17.md) · [新站操作](../missions/satellight/README.md) · [本機驗證日誌](verification/port-017.txt)
