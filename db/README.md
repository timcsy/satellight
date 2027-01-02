# 教師部署與任務保存

Vercel 專案的 Root Directory 使用儲存庫根目錄（若原本填了 frontend，請清除該設定），選 Next.js。使用 Node.js 24，安裝 npm ci，建置 npm run build。
網站使用 runtime 內已編譯的任務核心和 SateLink IndexedDB 適配程式，建置不需另外下載外部儲存庫。
更新核心時將 SateLink 放在相鄰目錄，核對 SateLink.rev，執行 tools/runtime.sh 並將兩個 runtime 產物一起審查。
預設不發布工作坊底圖。經授權的建置可透過 SATELLIGHT_MAP 指定本機底圖資料夾，產生的 maps.js 會公開，請先確認可散布。

1. 在 Neon 建立 PostgreSQL 資料庫，用 SQL Editor 執行 [schema.sql](schema.sql)。本機也可設定 DATABASE_URL 後執行 npm run db:setup。
2. Vercel 伺服器環境設定 DATABASE_URL，使用 Neon 提供的加密連線字串。建議給執行帳號 missions 的 SELECT、INSERT、UPDATE 以及 raw_chunks 的 SELECT、INSERT 即可。
3. 用 `openssl rand -hex 32` 分別產生 STATION_WRITE_TOKEN 和可選的 STATION_READ_TOKEN。勿加 NEXT_PUBLIC_ 前綴。重建部署後測試。沒有設定時 API 回覆 503，地面站仍能操作。
4. 「任務保存」輸入寫入金鑰，指定本機任務後按「開始同步」。只讀金鑰可列出及下載所有任務。這是教師小組共用金鑰模式，尚無個人帳號、班級隔離或權限稽核。學生開發與預覽部署使用另一個資料庫或完全不配置雲端，勿在未審查的學生程式環境輸入教師金鑰。
5. 瀏覽器關閉時同步停止。再次開啟相同來源，重新選擇舊任務及授權，核對先前上傳的內容後續傳。勿先清除瀏覽器資料。任務設定衝突時保留原資料，請下載本機原檔檢查。
6. 下載 ZIP 後比對原始 RX 和索引。二進位資料可解壓至獨立資料夾，使用「檔案／匯入」選資料夾。舊文字請將 rx.bin 作為舊文字檔匯入。重播時參考 manifest 的來源，模擬資料仍為模擬資料。

## 保存邊界

同步單位為原始接收位元組、時間索引及啟用時的設定快照，並保留來源和起始時間。
每批最多 256 KiB 或 1024 筆索引，交易確認後才移動游標。與本機核對的是已接收內容，未收到的空中封包不會被補造。
上傳中的清單代表已提交的前綴。結束接收後請等待最後確認，核對長度及下載副本，尤其是橫跨批次的大檔。
整場下載與歷史任務重載均會使用瀏覽器記憶體。飛行端 SD、控制紀錄、衍生檔與原始校正紀錄需另外保存。
長期典藏還需要異地備份及定期還原演練。建議使用獨立的備份帳號與 pg_dump，備份檔包含定位資料，請限制讀取者。
