"""Binary v1 simulation and receive-side engineering values."""

import math
import struct
from binascii import crc_hqx
from collections import Counter

import recovery
import sensor_stream
import temperature_batch
from receiver import Frame, GNSS, HEADER, SYNC

POWER = ["VepsG", "Vbatt", "Vsolar", "TS", "3V3", "5V", "3V3efuse"]
TEMPS = ["Tin", "Tout", "Tsink"]
FACES = ["Top", "Bottom", "A", "B", "C"]
NAMES = {
    229: "HISTORICAL_COPY",
    230: "XOR_PARITY",
    232: "EVENT_INVENTORY",
    234: "ARQ_HISTORY",
    235: "SIMPLEX_HISTORY",
    236: "FOUNTAIN",
    237: "SLIDING_FOUNTAIN",
    238: "LAYERED_FOUNTAIN",
    239: "EVENT_TRIGGER",
    sensor_stream.TYPE: "SENSOR_BATCH",
    1: "SESSION",
    16: "LIGHT",
    32: "GNSS",
    33: "RH",
    34: "PRESSURE",
    35: "TEMP",
    temperature_batch.TYPE: "TEMP_BATCH",
    temperature_batch.PACKED: "TEMP_PACKED",
    48: "IMU",
    49: "ATTITUDE",
    64: "POWER",
    126: "HEALTH",
}
SCENES = [
    "normal",
    "stale",
    "nofix",
    "saturation",
    "gap",
    "duplicate",
    "crc",
    "unknown",
    "silent",
    "version",
    "truncated",
    "storage",
]


def packet(kind, payload, seq, ms, flags=1):
    head = HEADER.pack(
        SYNC, 1, kind, flags, 1, seq & 0xFFFFFFFF, ms & 0xFFFFFFFF, len(payload)
    )
    return head + payload + struct.pack("<H", crc_hqx(head[2:] + payload, 65535))


class Simulator:
    def __init__(self):
        self.t = self.seq = 0

    def tick(self, scene="normal"):
        t = self.t
        self.t += 1
        if scene in ("silent", "storage"):
            return b""
        if scene == "gap":
            self.seq += 2
        chunks = []

        def add(k, p):
            chunks.append(packet(k, p, self.seq, t * 1000))
            self.seq += 1

        if not t:
            add(1, b"\x01")
        a = t / 18
        height = 15 + max(0, min(t * 5, (1800 - t) * 8))
        add(
            32,
            GNSS.pack(
                1800000000 + t,
                round((22.9999 + 0.004 * math.sin(a)) * 1e7),
                round((120.2189 + 0.005 * math.sin(a / 2)) * 1e7),
                height * 100,
                0 if scene == "nofix" else 1,
                12,
                86,
            ),
        )
        for i, v in enumerate(
            [28 + math.sin(a), 23 - height * 0.006, 32 + math.cos(a)]
        ):
            if scene != "stale" or i != 1:
                add(35, struct.pack("<Bh", 18 + i, round(v * 100)))
        add(33, struct.pack("<BH", 16, int(6300 + 900 * math.sin(a))))
        add(34, struct.pack("<BI", 17, int(101325 * math.exp(-height / 8400))))
        add(
            64,
            b"\x07"
            + b"".join(
                struct.pack("<BHH", i, 0, round(v * 400))
                for i, v in enumerate(
                    [
                        5.02,
                        7.9 - 0.6 * min(1, t / 1800),
                        6.1 + math.sin(a),
                        1.2,
                        3.31,
                        4.98,
                        3.29,
                    ]
                )
            ),
        )
        light = b"\x05"
        for i in range(5):
            v = round(8200 + 6000 * math.cos(a + i))
            sat = scene == "saturation" and i == 0
            light += struct.pack(
                "<BHB4H",
                i + 1,
                0,
                3 if sat else 1,
                v,
                int(0.82 * v),
                int(0.66 * v),
                65535 if sat else 3 * v,
            )
        add(16, light)
        add(
            48,
            struct.pack(
                "<BBH6h", 1, 48, 0, round(150 * math.sin(a)), 20, 16384, 0, 0, 250
            )
            + bytes(9),
        )
        add(
            49,
            struct.pack(
                "<BBH4h",
                1,
                2,
                0,
                round(16384 * math.cos(a)),
                0,
                0,
                round(16384 * math.sin(a)),
            ),
        )
        add(126, b"\x01")
        if scene == "unknown":
            add(0x90, struct.pack("<h", 1234))
        if scene == "duplicate":
            chunks.append(chunks[-1])
        if scene == "crc":
            chunks[1] = chunks[1][:-1] + bytes([chunks[1][-1] ^ 1])
        if scene == "version":
            chunks[1] = b"SL\x02" + chunks[1][3:]
        if scene == "truncated":
            chunks[1] = chunks[1][:10]
        return b"".join(chunks)


class Decoder:
    def __init__(self, sim):
        self.sim = sim
        self.last = {}
        self.gps_time = {}
        self.fast_gps_samples = 0
        self.stats = Counter()
        self.values = {}
        self.times = {}
        self.hex = {}
        self.fresh = {}

    def consume(self, f, now):
        prev = self.last.get(f.flight_id)
        if prev is not None:
            step = (f.sequence - prev) & 0xFFFFFFFF
            if not step or step >= 2**31:
                self.stats["duplicate" if not step else "late"] += 1
                return
            self.stats["gap"] += step - 1
        self.last[f.flight_id] = f.sequence
        k = f.kind
        self.hex[str(k)] = f.payload.hex()
        self.fresh[str(k)] = now if f.flags & 7 == 1 else None
        if f.flags & 6 or not f.flags & 1:
            self.stats["invalid"] += 1
            if k == 32 or (k == sensor_stream.TYPE and f.payload[:1] == b"\x01"):
                self.values["fix"] = 0
            return
        try:
            changes = self.parse(f)
        except (struct.error, ValueError, IndexError):
            self.fresh[str(k)]=None
            self.stats["malformed"] += 1
            if k == 32 or (k == sensor_stream.TYPE and f.payload[:1] == b"\x01"):
                self.values["fix"] = 0
            return
        if recovery.is_gps(f):
            self.gps_time[f.flight_id] = f.uptime_ms
        self.values.update(changes)
        self.times.update(dict.fromkeys(changes, now))

    def parse(self, f):
        k, p = f.kind, f.payload
        out = {}
        if k == recovery.COPY and p[:1] in (b"\x03", b"\x04"):
            origin, _ = recovery.unwrap(f)
            previous = self.gps_time.get(f.flight_id)
            if previous is not None and not (
                0 < ((origin.uptime_ms - previous) & 0xFFFFFFFF) < 2**31
            ):
                return {}
            if origin.flags & 7 != 1:
                return {}
            result = self.parse(origin)
            self.gps_time[f.flight_id] = origin.uptime_ms
            self.fast_gps_samples += (
                origin.payload[2] if origin.kind == sensor_stream.TYPE else 1
            )
            return result
        if k == sensor_stream.TYPE:
            channel, _, rows = sensor_stream.unpack(p, f.uptime_ms)
            v = rows[-1][1]
            if channel == 1:
                return self.parse(Frame(32, f.flags, f.flight_id, f.sequence, f.uptime_ms, GNSS.pack(*v)))
            if channel == 2:
                return {"independent_msl_m": v[0] / 100}
            if channel == 3:
                return {"Pa": v[0]}
            prefix = "a" if channel == 4 else "g"
            return {prefix + axis: x for axis, x in zip("xyz", v)}
        if k == 32:
            GNSS.unpack(p)
            return dict(f.position() or {}, fix=int(bool(f.position())))
        if k in temperature_batch.TYPES:
            if f.flags != 1:
                raise ValueError("batch flags")
            sensor, rows = temperature_batch.unpack(p, f.uptime_ms, k)
            return {TEMPS[sensor - 18]: rows[-1][1] / 100}
        if k in (33, 34, 35):
            i, v = struct.unpack({33: "<BH", 34: "<BI", 35: "<Bh"}[k], p)
            if k == 35:
                return {TEMPS[i - 18] if 18 <= i <= 20 else "Temp" + str(i): v / 100}
            return {"RH": v / 100} if k == 33 else {"Pa": v}
        if k in (16, 48, 49, 64):
            size = {16: 12, 48: 24, 49: 10, 64: 5}[k]
            offset = 2 if k == 49 else 1
            if not p[0] or len(p) != offset + size * p[0]:
                raise ValueError()
            for j in range(offset, len(p), size):
                row = p[j : j + size]
                i = row[0]
                if k == 16:
                    i, delta, q, *rgb = struct.unpack("<BHB4H", row)
                    face = FACES[i - 1] if 1 <= i <= 5 else str(i)
                    out.update(
                        {face + c: v if q & 1 else None for c, v in zip("RGBC", rgb)}
                    )
                    out[face + "Quality"] = q
                elif k == 64:
                    i, delta, v = struct.unpack("<BHH", row)
                    out["ADC" + str(i)] = v
                    if self.sim and i < 7:
                        out[POWER[i]] = v / 400
                elif k == 49:
                    out.update(
                        {
                            "q" + c: v / 16384 if p[1] else None
                            for c, v in zip("wxyz", struct.unpack("<H4h", row)[1:])
                        }
                    )
                    out["mode"] = p[1]
                else:
                    out.update(
                        zip(
                            ["ax", "ay", "az", "gx", "gy", "gz"],
                            struct.unpack_from("<6h", row, 3),
                        )
                    )
                    for idx, c in enumerate("xyz"):
                        out["m" + c] = int.from_bytes(
                            row[15 + 3 * idx : 18 + 3 * idx], "little", signed=True
                        )
        elif k not in NAMES:
            self.stats["unknown"] += 1
        return out
