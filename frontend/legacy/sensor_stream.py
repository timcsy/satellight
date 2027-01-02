"""SateLink E4. Keep raw integer units and native sample times."""

import csv
from receiver import Frame, GNSS

TYPE = 0xE4
# Negative widths identify signed fields.
SCHEMA = {
    1: ("gps", (32, -32, -32, -32, 8, 8, 16)),
    2: ("msl_cm", (-32,)),
    3: ("pressure_pa", (32,)),
    4: ("accel_raw", (-16, -16, -16)),
    5: ("gyro_raw", (-16, -16, -16)),
}


def unpack(payload, ms):
    if len(payload) < 3 or payload[0] not in SCHEMA or not 1 <= payload[2] <= 24:
        raise ValueError("E4 schema")
    kind, sensor, n = payload[:3]
    pos = 3
    cols = []
    for field in (16, *SCHEMA[kind][1]):
        if pos >= len(payload):
            raise ValueError("missing column")
        mode, w = divmod(payload[pos], 64)
        pos += 1
        bits = abs(field)
        if mode >= min(n, 3) or (w >= bits if mode else w != bits):
            raise ValueError("bad predictor")
        size = (mode * bits + (n - mode) * w + 7) // 8
        data = int.from_bytes(payload[pos : pos + size], "little")
        pos += size
        if pos > len(payload):
            raise ValueError("short column")
        values = []
        for i in range(n):
            width = bits if i < mode else w
            x = data & ((1 << width) - 1)
            data >>= width
            if mode and i >= mode:
                x = values[-1] + ((x >> 1) ^ -(x & 1))
                if mode == 2:
                    x += values[-1] - values[-2]
                x &= 0xFFFFFFFF
                if field < 0 and x >= 2**31:
                    x -= 2**32
            elif field < 0 and x >= 1 << (bits - 1):
                x -= 1 << bits
            if not (
                -(1 << (bits - 1)) <= x < 1 << (bits - 1)
                if field < 0
                else 0 <= x < 1 << bits
            ):
                raise ValueError("field overflow")
            values.append(x)
        if data:
            raise ValueError("nonzero padding")
        cols.append(values)
    offsets = cols[0]
    if pos != len(payload) or offsets[0] or offsets != sorted(offsets):
        raise ValueError("invalid block")
    return (
        kind,
        sensor,
        [
            ((ms - offsets[-1] + t) & 0xFFFFFFFF, v)
            for t, v in zip(offsets, zip(*cols[1:]))
        ],
    )


def gps_frames(f):
    if f.kind == 32:
        yield f
    elif f.kind == TYPE and f.payload[:1] == b"\x01":
        _, _, rows = unpack(f.payload, f.uptime_ms)
        for t, v in rows:
            yield Frame(32, f.flags, f.flight_id, f.sequence, t, GNSS.pack(*v))


def export(frames, stream):
    writer = csv.writer(stream)
    writer.writerow(
        [
            "flight",
            "seq",
            "flags",
            "channel",
            "source",
            "ms",
            "v1",
            "v2",
            "v3",
            "v4",
            "v5",
            "v6",
            "v7",
        ]
    )
    for f in frames:
        if f.kind == TYPE:
            k, s, rows = unpack(f.payload, f.uptime_ms)
            for t, v in rows:
                writer.writerow(
                    [
                        f.flight_id,
                        f.sequence,
                        f.flags,
                        SCHEMA[k][0],
                        s,
                        t,
                        *v,
                        *([""] * (7 - len(v))),
                    ]
                )
