"""Render a separate BalloonReceiver teaching archive. Never change the binary RX."""

import argparse
import io
import json
import sqlite3
import struct
import zipfile
from collections import Counter
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import sensor_stream
import temperature_batch
from receiver import GNSS
from telemetry import POWER

LOCAL = timezone(timedelta(hours=8))
INTERVALS = (1, 2, 5, 10, 30, 60)
TEMP_IDS = {18: "Tin", 19: "Tout", 20: "Tsink"}


def coordinate(e7, width):
    # Round as a total number of 1/10000 minutes, then split. Carries 59.99995.
    units = (abs(e7) * 600000 + 5000000) // 10000000
    deg, rem = divmod(units, 600000)
    return f"{deg:0{width}d}{rem // 10000:02d}.{rem % 10000:04d}"


def gga(payload):
    utc, lat, lon, alt, fix, sats, hdop = GNSS.unpack(payload)
    if (
        not utc
        or not fix
        or abs(lat) > 900000000
        or abs(lon) > 1800000000
        or sats > 99
        or fix > 8
    ):
        return None
    stamp = datetime.fromtimestamp(utc, UTC).strftime("%H%M%S")
    # v1 has no geoid separation, differential correction age or station ID.
    body = (
        f"GPGGA,{stamp}.00,{coordinate(lat, 2)},{'S' if lat < 0 else 'N'},"
        f"{coordinate(lon, 3)},{'W' if lon < 0 else 'E'},{fix},{sats:02d},"
        f"{hdop / 100:.1f},{alt / 100:.1f},M,,M,,"
    ).encode("ascii")
    checksum = 0
    for byte in body:
        checksum ^= byte
    return b"$" + body + f"*{checksum:02X}\r\n".encode("ascii")


def br_gga_log(line):
    # BR inserts zero between consecutive commas after raw capture, before GGA logging.
    return b",".join(x or b"0" for x in line.split(b","))


def power(data, cal):
    if not data or len(data) != 1 + data[0] * 5:
        return None
    values = {}
    for channel, delta, adc in struct.iter_unpack("<BHH", data[1:]):
        if channel < len(POWER) and cal[channel] is not None:
            scale, bias = cal[channel]
            values[channel] = adc * scale + bias
    if len(values) != 7:
        return None
    return ("$ADC," + ",".join(f"{values[i]:.2f}" for i in range(7)) + "\r\n").encode(
        "ascii"
    )


def select_frames(db, interval, temp_id, cal, skips):
    previous = origin = flight = None
    elapsed = 0
    bucket = None
    selected = {}
    for flight_id, seq, ms, k, flags, blob in db.execute(
        "select flight,seq,ms,kind,flags,payload from frames order by rowid"
    ):
        if flight is None:
            flight = flight_id
        if flight != flight_id:
            raise ValueError("同一紀錄含多個任務 ID，請先分開任務")
        if previous is not None and not 0 < ((seq - previous) & 0xFFFFFFFF) < 2**31:
            skips["duplicate_or_late"] += 1
            continue
        previous = seq
        if origin is None:
            origin = ms
        delta = (ms - origin) & 0xFFFFFFFF
        if delta < 2**31:
            elapsed += delta
            origin = ms
        index = elapsed // (interval * 1000)
        if index != bucket:
            if selected:
                yield bucket * interval, selected
            selected = {}
            bucket = index
        # The legacy lesson uses the final reading at the frame timestamp.
        # temperature_batch.py exports every individual reading and timestamp.
        if k == sensor_stream.TYPE:
            try:
                channel, _, readings = sensor_stream.unpack(blob, ms)
            except ValueError:
                skips["invalid_batch"] += 1
                continue
            if channel == 1:
                k, blob = 32, GNSS.pack(*readings[-1][1])
        if k in temperature_batch.TYPES:
            try:
                sensor, readings = temperature_batch.unpack(blob, ms, k)
            except ValueError:
                skips["invalid_batch"] += 1
                continue
            k, blob = 35, struct.pack("<Bh", sensor, readings[-1][1])
        if k not in (32, 35, 64):
            continue
        if k == 35 and (not blob or blob[0] != temp_id):
            continue
        if flags & 7 != 1:
            selected.pop(k, None)
            skips["invalid_flag"] += 1
            continue
        line = None
        if k == 35 and len(blob) == 3:
            line = f"$Temp,{struct.unpack_from('<h', blob, 1)[0] / 100:.2f}\r\n".encode(
                "ascii"
            )
        elif k == 32 and len(blob) == GNSS.size:
            line = gga(blob)
        elif k == 64:
            line = power(blob, cal)
        if line is None:
            skips[
                {
                    32: "invalid_gnss_or_utc",
                    35: "invalid_temp",
                    64: "incomplete_or_uncalibrated_adc",
                }[k]
            ] += 1
            selected.pop(k, None)
        else:
            selected[k] = line
    if selected:
        yield bucket * interval, selected


def render(db, name, cfg, interval=1, temp_id=18, port_index=0):
    if (
        interval not in INTERVALS
        or temp_id not in TEMP_IDS
        or not 0 <= port_index <= 255
    ):
        raise ValueError("輸出參數無效")
    if name.endswith("-legacy"):
        raise ValueError("舊文字任務請直接下載 RX 原始檔")
    first = db.execute("select t from frames order by rowid limit 1").fetchone()
    if not first:
        raise ValueError("尚無二進位封包")
    sim = name.endswith("-sim")
    cal = [[1 / 400, 0]] * 7 if sim else cfg.get("calibration", [None] * 7)
    stamp = datetime.fromtimestamp(first[0], LOCAL).strftime("%Y%m%d_%H%M%S")
    skips = Counter()
    counts = Counter()
    raw = bytearray()
    position = bytearray()
    parts = {}
    segment = bytearray()
    deadline = 180
    schedule = ["offset_ms,start,length"]

    def rotate():
        if segment:
            parts[f"Log/BR_{stamp}{len(parts):03d}.log"] = bytes(segment)
            segment.clear()

    for second, lines in select_frames(db, interval, temp_id, cal, skips):
        if second >= deadline:
            rotate()
            deadline += (1 + (second - deadline) // 180) * 180
        start = len(raw)
        for k in (35, 64, 32):
            if k not in lines:
                continue
            line = lines[k]
            counts[{35: "Temp", 64: "ADC", 32: "GPGGA"}[k]] += 1
            raw.extend(line)
            segment.extend(line)
            if k == 32:
                position.extend(br_gga_log(line))
        schedule.append(f"{second * 1000},{start},{len(raw) - start}")
        if len(segment) >= 512000:
            rotate()
            deadline = second + 180
    rotate()
    if not raw:
        raise ValueError("沒有可輸出的定位、溫度或已校正的 ADC")
    rxfile = f"Log/SerialPortRx{stamp}{port_index:02d}.log"
    meta = dict(
        source=name,
        simulated=sim,
        derived=True,
        temperature_reduction="E2/E3: final sample of each batch, then last reading per interval",
        source_units="centi_C; text output in C",
        timezone="UTC+08:00",
        start_local=stamp,
        interval_s=interval,
        temperature=TEMP_IDS[temp_id],
        power_order=POWER,
        calibration=cal,
        counts=dict(counts),
        skipped=dict(skips),
        rx=rxfile,
        segments=len(parts),
        encoding="ASCII CRLF",
        verified_with_windows_exe=False,
    )
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr(rxfile, bytes(raw))
        for path, content in parts.items():
            z.writestr(path, content)
        if position:
            z.writestr(f"Log/GPGGA_{stamp}.log", bytes(position))
        z.writestr("manifest.json", json.dumps(meta, ensure_ascii=False, indent=2))
        z.writestr("timeline.csv", "\r\n".join(schedule) + "\r\n")
        z.write(Path(__file__).with_name("replay_br.py"), "replay_br.py")
        z.writestr(
            "README.txt",
            (
                "模擬教學資料，非真實飛行。"
                if sim
                else "由任務紀錄降採樣產生，非原始接收檔。"
            )
            + f"""
溫度批次 E2/E3 只取批末值。每 {interval} 秒取各類最後一筆；溫度為 {TEMP_IDS[temp_id]}。
有效筆數：{dict(counts)}。略過：{dict(skips)}。
回放用 {rxfile}。BR 分段是同一串資料，不要重複傳送。
GPGGA 分檔依原程式補空欄，並保留原 checksum，不用作 NMEA 來源。
解壓後在原版 Map 取消勾選 Enable/Disable Refresh Plot，選取上述 RX 檔。
勾選 Data From File，確認 File OK，再勾回 Refresh Plot，到 Monitor 看結果。
檔案模式會快速讀取。關閉原版後以 py replay_br.py --compare-file "D:/test/Log" 比對。
若需依時間回放，以 Windows 虛擬串口配對，讓 BalloonReceiver 開其中一端，例如 COM7。
另一端若為 COM8，執行 py -m pip install pyserial 後，
執行 py replay_br.py --virtual-port COM8 --baud 9600。兩端速率須一致。
僅限離線虛擬串口，不可接實體電台。無參數執行只核對資料，不會開埠。
關閉原版軟體後，可執行 py replay_br.py --compare "D:/test/Log" 比對該次獨立紀錄。
個別匯出包仍須獨立驗證。請保留 manifest.json。
""",
        )
    return output.getvalue()


def export_folder(folder, interval=1, temp_id=18, port_index=0):
    db = sqlite3.connect(
        (folder / "events.db").resolve().as_uri() + "?mode=ro", uri=True
    )
    try:
        db.execute("BEGIN")
        return render(
            db,
            folder.name,
            json.loads((folder / "config.json").read_text()),
            interval,
            temp_id,
            port_index,
        )
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--interval", type=int, choices=INTERVALS, default=1)
    parser.add_argument("--temp-id", type=int, choices=TEMP_IDS, default=18)
    parser.add_argument("--port-index", type=int, default=0)
    args = parser.parse_args()
    content = export_folder(args.folder, args.interval, args.temp_id, args.port_index)
    with args.output.open("xb") as f:
        f.write(content)
