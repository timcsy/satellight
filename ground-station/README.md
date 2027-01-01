# Satellight 獨立地面站

[功能驗收表](requirements.md)是交付基準。新介面須涵蓋既有功能。
[BalloonReceiver 分析](br-test/analysis.md)與[早期方案](br-test/legacy.md)供對照。
現場運作不依賴舊程式、虛擬 COM、文字轉碼或網路。

## 資料流

E220 → USB 串口 → 原始位元組保存 → [二進位 v1](../protocol/binary-format.md)
驗證與解碼 → 本機事件、儀表板、任務回放。即時與回放共用接收核心。

## 本機測試

在專案根目錄執行以下指令。只用 Python 標準函式庫。

~~~sh
python3 -B -m unittest discover -s ground-station -v
~~~

[receiver.py](receiver.py) 的 Receiver 接受可寫的二進位檔案物件。
每次 feed 傳入一批 bytes，先寫入並 flush，再回傳通過 CRC 的 Frame 清單。
結束時呼叫 feed(b"", eof=True) 排空尾段。未知類型保留 payload。
Frame.position() 僅回傳有效 GNSS 定位。若長度遭破壞但仍在上限內，
可能要等到累積足量資料或 EOF 才能重新同步。尚未實作串口驅動、持久化索引及介面對接。
