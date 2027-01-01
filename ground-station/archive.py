"""Offline imports only. Never feed legacy text into the serial path."""

import io
import math
import shutil
import tempfile
import time
from binascii import crc_hqx
from datetime import UTC, datetime
from pathlib import Path

from receiver import HEADER, SYNC
from station import Run
from telemetry import POWER


def number(s):
    x = float(s)
    if not math.isfinite(x):
        raise ValueError()
    return x


def coord(value, side, positive, negative, limit):
    degrees, minutes = divmod(number(value), 100)
    result = degrees + minutes / 60
    if not 0 <= result <= limit or minutes >= 60 or side not in (positive, negative):
        raise ValueError()
    return result if side == positive else -result


def legacy_line(line):
    text = line.decode("ascii").strip()
    if "*" in text and text.startswith(("$GPGGA,", "$GNGGA,")):
        text, checksum = text.rsplit("*", 1)
        xor = 0
        for c in text[1:]:
            xor ^= ord(c)
        if xor != int(checksum, 16):
            raise ValueError()
    cols = text.split(",")
    tag = cols[0]
    if tag in ("$GPGGA", "$GNGGA"):
        quality = int(cols[6])
        if not 0 <= quality <= 255:
            raise ValueError()
        if not quality:
            return 32, {"fix": 0}
        if not cols[1][:6].isdigit() or len(cols[1]) < 6:
            raise ValueError()
        return 32, dict(
            fix=1,
            fix_quality=quality,
            utc_time=cols[1][:2] + ":" + cols[1][2:4] + ":" + cols[1][4:6],
            latitude=coord(cols[2], cols[3], "N", "S", 90),
            longitude=coord(cols[4], cols[5], "E", "W", 180),
            satellites=int(cols[7]) if cols[7] else None,
            hdop=number(cols[8]) if cols[8] else None,
            altitude_msl_m=number(cols[9]) if cols[9] else None,
        )
    if tag == "$Temp":
        return 35, {"Tin": number(cols[1]) if cols[1] else None}
    if tag == "$ADC":
        return 64, {
            key: number(val) if val else None
            for key, val in zip(POWER, (cols[1:] + [""] * 7))
        }
    return 255, {}


def legacy(run, source, base):
    run.db.execute(
        "create table legacy_gps(t real,utc text,lat real,lon real,alt real,quality int,sats int,hdop real)"
    )
    seen = False
    for i, line in enumerate(source):
        if len(line) > 65536:
            raise ValueError("文字行過長，請檢查檔案格式")
        now = base + i * 0.25
        run.cap.now = now
        run.cap.write(line)
        run.last_rx = now
        try:
            k, values = legacy_line(line)
        except (IndexError, ValueError, OverflowError):
            run.dec.stats["malformed"] += 1
            k, values = 255, {}
            if line.startswith((b"$GPGGA,", b"$GNGGA,")):
                values["fix"] = 0
        if k == 255:
            run.dec.stats["unknown"] += 1
        else:
            seen = True
        if k == 32:
            run.db.execute(
                "insert into legacy_gps values(?,?,?,?,?,?,?,?)",
                (
                    now,
                    *(
                        values.get(x)
                        for x in [
                            "utc_time",
                            "latitude",
                            "longitude",
                            "altitude_msl_m",
                            "fix_quality",
                            "satellites",
                            "hdop",
                        ]
                    ),
                ),
            )
        run.dec.values.update(values)
        run.dec.times.update(dict.fromkeys(values, now))
        run.rx.types[k] += 1
        run.dec.hex[str(k)] = line[:1024].hex()
        run.ingest(b"", now)
    if not seen:
        raise ValueError("未找到可識別的 Temp、ADC 或 GGA")


def binary(run, source, base):
    # Feed the same decoder used for live capture, retaining all bytes.
    # Boundaries at sync candidates are only hints; CRC and length decide.
    blob = source.getvalue()
    start = elapsed = 0
    last = None
    while start < len(blob):
        hit = blob.find(SYNC, start)
        if hit < 0 or hit + HEADER.size > len(blob):
            run.ingest(blob[start:], base + elapsed / 1000, snapshot=False)
            break
        if hit > start:
            run.ingest(blob[start:hit], base + elapsed / 1000, snapshot=False)
        _, version, _, _, _, _, ms, n = HEADER.unpack_from(blob, hit)
        stop = hit + HEADER.size + n + 2
        valid = (
            version == 1
            and n <= 1024
            and stop <= len(blob)
            and crc_hqx(blob[hit + 2 : stop - 2], 65535)
            == int.from_bytes(blob[stop - 2 : stop], "little")
        )
        if valid:
            if last is not None:
                delta = (ms - last) & 0xFFFFFFFF
                if 250 <= delta < 86400000:
                    run.ingest(b"", base + elapsed / 1000)
                    elapsed += delta
                    last = ms
            else:
                last = ms
        else:
            stop = blob.find(SYNC, hit + 2)
            if stop < 0:
                stop = len(blob)
        run.ingest(blob[hit:stop], base + elapsed / 1000, snapshot=False)
        start = stop
    run.ingest(b"", base + elapsed / 1000, eof=True)
    if not run.rx.types:
        raise ValueError("未找到 CRC 有效的 Satellight v1 封包")


def load(st, mode, blob):
    if mode not in ("legacy", "binary"):
        raise ValueError("檔案類型")
    name = datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f-") + mode
    tmp = Path(tempfile.mkdtemp(prefix=".stage-", dir=st.root))
    try:
        cfg = st.cfg.copy()
        if mode == "legacy":
            cfg.update(fields=[], counters=[])
        run = Run(tmp / name, cfg, mode)
        try:
            run.log("status", "離線匯入，時間軸為重建值")
            (legacy if mode == "legacy" else binary)(run, io.BytesIO(blob), time.time())
        finally:
            run.close()
        run.path.rename(st.root / name)
        return name
    finally:
        shutil.rmtree(tmp)
