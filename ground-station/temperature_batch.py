"""Experimental E2/E3 temperature batches. Export all sample times, including wraps."""

import argparse
import csv
import io
import struct
import sys
from pathlib import Path

from receiver import Receiver

TYPE = 0xE2
PACKED = 0xE3
TYPES = (TYPE, PACKED)


def unpack_packed(data, end_ms):
    """Decode a complete E3 block before exposing any measurements."""
    if len(data) < 9:
        raise ValueError("short E3")
    sensor, count, mode, tw, vw, dt, first = struct.unpack_from("<BBBBBHh", data)
    if sensor not in (18, 19, 20) or not 2 <= count <= 32 or mode > 2 or tw > 16:
        raise ValueError("E3 header")
    if (mode == 0 and vw != 16) or vw > 16 + mode or (mode == 2 and count < 3):
        raise ValueError("E3 predictor")
    seeds = 2 if mode == 2 else 1
    start = 7 + 2 * seeds
    length = tw * (count - 1) + vw * (count - seeds)
    if len(data) != start + (length + 7) // 8:
        raise ValueError("E3 length")
    bits = int.from_bytes(data[start:], "little")
    if bits >> length:
        raise ValueError("E3 padding")

    def take(width):
        nonlocal bits
        result = bits & ((1 << width) - 1)
        bits >>= width
        return result

    elapsed = [0]
    for _ in range(count - 1):
        elapsed.append(elapsed[-1] + dt + take(tw))
    if elapsed[-1] > 65535:
        raise ValueError("E3 time span")
    values = [first]
    if mode == 2:
        values.append(struct.unpack_from("<h", data, 9)[0])
    for _ in range(count - seeds):
        code = take(vw)
        if mode == 0:
            x = code - 65536 if code >= 32768 else code
        else:
            x = values[-1] + ((code >> 1) ^ -(code & 1))
            if mode == 2:
                x += values[-1] - values[-2]
        if not -32768 <= x <= 32767:
            raise ValueError("E3 residual overflow")
        values.append(x)
    return sensor, [
        ((end_ms - elapsed[-1] + t) & 0xFFFFFFFF, x) for t, x in zip(elapsed, values)
    ]


def unpack(data, end_ms, kind=TYPE):
    if kind == PACKED:
        return unpack_packed(data, end_ms)
    if kind != TYPE:
        raise ValueError("unknown batch")
    if len(data) < 5:
        raise ValueError("short batch")
    sensor, count, mode, raw = struct.unpack_from("<BBBh", data)
    if (
        sensor not in (18, 19, 20)
        or not 2 <= count <= 32
        or mode not in (0, 1)
        or len(data) != 5 + (4 - mode) * (count - 1)
    ):
        raise ValueError("invalid temperature batch")
    samples = [(0, raw)]
    elapsed = 0
    for dt, x in struct.iter_unpack("<Hb" if mode else "<Hh", data[5:]):
        elapsed += dt
        raw = raw + x if mode else x
        if not -32768 <= raw <= 32767 or elapsed > 65535:
            raise ValueError("invalid temperature range")
        samples.append((elapsed, raw))
    return sensor, [
        ((end_ms - elapsed + offset) & 0xFFFFFFFF, x) for offset, x in samples
    ]


def export(stream, output):
    writer = csv.writer(output)
    writer.writerow(["flight", "sequence", "uptime_ms", "sensor", "centi_C", "flags"])
    reader = Receiver(io.BytesIO())
    while True:
        block = stream.read(4096)
        for f in reader.feed(block, eof=not block):
            if f.kind not in (*TYPES, 35):
                continue
            if f.kind == 35 and len(f.payload) == 3:
                sensor, raw = struct.unpack("<Bh", f.payload)
                rows = [(f.uptime_ms, raw)]
            elif f.kind in TYPES and f.flags == 1:
                try:
                    sensor, rows = unpack(f.payload, f.uptime_ms, f.kind)
                except ValueError:
                    reader.counts["malformed"] += 1
                    continue
            else:
                reader.counts["malformed"] += 1
                continue
            for ms, value in rows:
                writer.writerow(
                    [
                        f.flight_id,
                        f.sequence,
                        ms,
                        sensor,
                        value if f.flags == 1 else "",
                        f.flags,
                    ]
                )
        reader.raw.seek(0)
        reader.raw.truncate()
        if not block:
            break
    return reader.counts


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("rx", type=Path)
    with args.parse_args().rx.open("rb") as src:
        print(export(src, sys.stdout), file=sys.stderr)
