"""Deterministic classroom link. No access to station state, files or serial ports."""

import io
import math
import re
import struct

from br_export import gga, power
from receiver import GNSS, Receiver
from telemetry import packet

# Non-flight classroom extensions for terminal and Hello.
CHAT, HELLO = 0xE0, 0xE1
CAL = [(1 / 400, 0)] * 7


def line(s):
    return (s + "\r\n").encode("ascii")


def checksum(body):
    result = 0
    for b in body.encode("ascii"):
        result ^= b
    return f"${body}*{result:02X}"


def gps_source(second, target, scene):
    """Two fixes per second, competing type, bad checksum and partial line."""
    fix = 0 if scene == "nofix" else 1
    for offset in (0, 1):
        t = 2 * second + offset
        data = GNSS.pack(
            1800000000 + second,
            229999000 + t * 250,
            1202189000 + t * 320,
            1500 + t * 100,
            1,
            12,
            90,
        )
        body = gga(data).decode().split("*")[0][1:]
        if not fix:
            body = body.replace(",1,12,", ",0,12,")
        g = checksum(body)
        f = body.split(",")
        r = checksum(
            f"GPRMC,{f[1]},{'A' if fix else 'V'},{','.join(f[2:6])},0.0,0.0,150127,,,A"
        )
        yield from (g, r)
    yield (g if target == "GGA" else r)[:-1] + "Z"
    yield "$GPGGA,0800"


def nmea(s):
    if (
        not re.fullmatch(r"\$GP(GGA|RMC),[^*]+\*[A-F0-9]{2}", s)
        or checksum(s[1:-3]) != s
    ):
        return None
    f = s[1:-3].split(",")
    if f[0] == "GPGGA":
        lat, lon, fix, alt = f[2], f[4], int(f[6]), float(f[9])
    else:
        lat, lon, fix, alt = f[3], f[5], int(f[2] == "A"), None

    def degrees(x):
        d, m = divmod(float(x), 100)
        return round((d + m / 60) * 1e7)

    return degrees(lat), degrees(lon), fix, alt


def produce(c, trace):
    task = c["task"]
    if task == "chat":
        msg = c["message"]
        if not re.fullmatch("[ -~]{1,64}", msg):
            raise ValueError("請輸入 1–64 個可列印 ASCII 字元")
        yield line(msg), packet(CHAT, msg.encode(), 1, 0)
        return
    for i in range(10):
        seq = i + 1
        ms = seq * 1000
        if task == "gps":
            target = c["target"]
            latest = None
            for s in gps_source(i, target, c["scene"]):
                valid = nmea(s)
                accept = valid and s[3:6] == target
                trace.append(
                    [
                        ms - 1000,
                        s,
                        "候選"
                        if accept
                        else "其他句型"
                        if valid
                        else "校驗失敗或未收齊",
                    ]
                )
                if accept:
                    latest = s
            if not latest:
                continue
            lat, lon, fix, alt = nmea(latest)
            if alt is None and c["tx"] == "bin":
                raise ValueError("RMC 沒有高度，請改用 GGA 產生完整 v1 GNSS")
            blob = GNSS.pack(
                1800000000 + i, lat, lon, round((alt or 0) * 100), fix, 12, 90
            )
            yield line(latest), packet(32, blob, seq, ms) if alt is not None else None
        elif task == "hello":
            yield (
                line(f"SECEP,{seq},Hello World"),
                packet(HELLO, b"Hello World", seq, ms),
            )
        elif task == "adc":
            volts = [5.02, 7.90 - i * 0.08, 6.10, 1.20, 3.31, 4.98, 3.29]
            if c["swap"]:
                volts[1], volts[2] = volts[2], volts[1]
            blob = b"\x07" + b"".join(
                struct.pack("<BHH", j, 0, round(v * 400)) for j, v in enumerate(volts)
            )
            yield power(blob, CAL), packet(64, blob, seq, ms)
        elif task in ("temp", "monitor"):
            raw = int(c["raw"]) + i
            bad = c["invalid"] and seq == 4
            if not -32768 <= raw <= 32767:
                raise ValueError("十筆內溫須落在 int16 範圍")
            val = "NA" if bad else f"{raw / 100:.2f}"
            if task == "temp":
                text = f"SECEP,{seq},TEMP,{val}"
            else:
                if not re.fullmatch(r"\$[a-zA-Z0-9_]{1,20}", c["tag"]):
                    raise ValueError("標頭請使用 $ 加英數或底線")
                text = (
                    c["tag"]
                    + c["sep"]
                    + ("NA" if bad else str(raw) if c["integer"] else val)
                )
            blob = struct.pack("<Bh", int(c["sensor"]), 0 if bad else raw)
            yield line(text), packet(35, blob, seq, ms, 4 if bad else 1)
        else:
            raise ValueError("未知練習")


def decode(wire, c):
    # Never use the transmitter's task or settings to infer the receiver schema.
    row = {"hit": False, "status": "未識別", "seq": None}

    def show(value):
        value = value * float(c["gain"]) + float(c["bias"])
        if not math.isfinite(value):
            raise ValueError("請檢查倍率及偏移")
        row.update(value=round(value, 6), status="已解析")

    def position(lat, lon, fix, alt):
        row.update(status="有效定位" if fix else "無定位")
        if fix:
            row.update(point=[lat / 1e7, lon / 1e7], alt=alt)

    if c["rx"] == "bin":
        reader = Receiver(io.BytesIO())
        frames = reader.feed(wire, eof=True)
        if not frames:
            row["status"] = "CRC 錯誤" if reader.counts["crc"] else "無有效 v1 封包"
            return row
        f = frames[0]
        row.update(
            seq=f.sequence, kind=f.kind, flags=f.flags, payload=f.payload.hex(" ")
        )
        if f.kind != int(c["kind"]):
            return row
        row["hit"] = True
        if f.kind in (CHAT, HELLO):
            row.update(status=f.payload.decode())
        elif f.kind == 35:
            sensor, raw = struct.unpack("<Bh", f.payload)
            row["text"] = f"$Temp,{raw / 100:.2f}" if f.flags == 1 else "NA"
            if sensor != int(c["expect"]):
                row["status"] = "感測器 ID 不符"
            elif f.flags != 1:
                row["status"] = "NA"
            else:
                show(raw / 100)
        elif f.kind == 64:
            row["text"] = power(f.payload, CAL).decode().strip()
            channels = {j: v for j, _, v in struct.iter_unpack("<BHH", f.payload[1:])}
            ch = int(c["column"]) - 2
            if ch in channels:
                show(channels[ch] / 400)
            else:
                row["status"] = "欄位超界"
        elif f.kind == 32:
            _, lat, lon, alt, fix, _, _ = GNSS.unpack(f.payload)
            position(lat, lon, fix, alt / 100)
            if fix:
                row["text"] = gga(f.payload).decode().strip()
        return row
    if (
        not wire.endswith(b"\r\n")
        or not wire[:-2].isascii()
        or not wire[:-2].decode().isprintable()
    ):
        row["status"] = "非完整 ASCII 行"
        return row
    s = wire[:-2].decode()
    if c["header"] == "*":
        row.update(hit=True, status=s)
        return row
    fields = s.split(c["delimiter"])
    if fields[0] != c["header"]:
        return row
    row["hit"] = True
    if fields[0] in ("$GPGGA", "$GPRMC"):
        pos = nmea(s)
        if pos:
            position(*pos)
        else:
            row["status"] = "NMEA 校驗失敗"
    elif fields[0] == "SECEP":
        if len(fields) >= 3 and fields[1].isdigit():
            if fields[2:] == ["Hello World"]:
                row.update(seq=int(fields[1]), status="Hello World")
            elif (
                len(fields) == 4
                and fields[2] == "TEMP"
                and re.fullmatch(r"NA|-?\d+\.\d{2}", fields[3])
            ):
                row.update(seq=int(fields[1]), status="NA")
                if fields[3] != "NA":
                    show(float(fields[3]))
    else:
        col = int(c["column"]) - 1
        if not 0 <= col < len(fields):
            row["status"] = "欄位超界"
        elif fields[col] == "NA":
            row["status"] = "NA"
        elif re.fullmatch(r"-?\d+(\.\d+)?", fields[col]):
            show(float(fields[col]))
        else:
            row["status"] = "非數值"
    return row


def starter(c):
    """Interpret only the named blanks in Unit J, never execute student code."""
    if not c.get("practice"):
        return c
    if c["task"] == "gps":
        ports = [c[k].strip() for k in ("port1", "port2")]
        if any(p not in ("RF_UART", "Serial", "") for p in ports):
            raise ValueError("本題只接受 RF_UART、Serial 或留空")
        if ports[0] and ports[0] == ports[1]:
            raise ValueError("兩行都指向同一個輸出端，試著分開兩端")
        return dict(c, forward="RF_UART" in ports, echo="Serial" in ports)
    if c["task"] == "chat":
        if any(not re.fullmatch("[ -~]{1,16}", c[k]) for k in ("command", "reply")):
            raise ValueError("請填入辨認的指令與回應")
        return dict(c, ping=True)
    return c


def simulate(c):
    c = starter(c)
    trace = []
    pairs = list(produce(c, trace))
    up = c["task"] == "chat" and c["direction"] == "up"
    sender = c["rx"] if up else c["tx"]
    decoder = dict(c, rx=c["tx"], header="*", kind=CHAT) if up else c
    frames = [p[int(sender == "bin")] for p in pairs]
    if c["task"] in ("hello", "temp"):
        trace.extend(
            [i * 1000, "USB", a.decode().strip()] for i, (a, _) in enumerate(pairs, 1)
        )
    if c["task"] == "gps":
        if c["echo"]:
            trace.extend(
                [i * 1000, "USB", a.decode().strip()]
                for i, (a, _) in enumerate(pairs, 1)
            )
        if not c["forward"]:
            frames = []
    tx = []
    rx = []

    for i, wire in enumerate(frames, 1):
        time = i * 1000
        tx.append({"ms": time, "hex": wire.hex(" "), "up": up})
        if c["channel"] != c["listen"] or (c["scene"] == "loss" and i % 3 == 0):
            continue
        if c["scene"] == "damage" and i in (1, 4):
            damaged = bytearray(wire)
            damaged[-3] ^= 0x80
            wire = bytes(damaged)
        for n in range(2 if c["scene"] == "duplicate" and i % 3 == 0 else 1):
            rx.append(
                dict(
                    ms=time
                    + (1600 if c["scene"] == "delay" and i % 3 == 0 else 20)
                    + n,
                    hex=wire.hex(" "),
                    up=up,
                    **decode(wire, decoder),
                )
            )
    rx.sort(key=lambda r: r["ms"])
    command, reply = (
        (c["command"], c["reply"]) if c.get("practice") and up else ("PING", "PONG")
    )
    if up and rx and c["ping"] and rx[0]["hit"] and rx[0]["status"] == command:
        wire = (
            packet(CHAT, reply.encode(), 1, 1100) if c["tx"] == "bin" else line(reply)
        )
        tx.append({"ms": 1100, "hex": wire.hex(" "), "up": False})
        rx.append(dict(ms=1120, hex=wire.hex(" "), up=False, **decode(wire, c)))
    unique = len({r["seq"] for r in rx if r["seq"] is not None})
    measurable = c["task"] in ("hello", "temp") or (
        c["tx"] == "bin" and c["task"] != "chat"
    )
    return {
        "tx": tx,
        "rx": rx,
        "trace": trace,
        "unique": unique if measurable and tx else None,
        "sizes": [
            sum(len(p[j]) for p in pairs) if pairs[0][j] else None for j in range(2)
        ],
    }
