"""Experimental E2 temperature batches. Export all sample times, including wraps."""

import argparse
import csv
import io
import struct
import sys
from pathlib import Path

from receiver import Receiver

TYPE = 0xE2


def unpack(data, end_ms):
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
            if f.kind not in (TYPE, 35):
                continue
            if f.kind == 35 and len(f.payload) == 3:
                sensor, raw = struct.unpack("<Bh", f.payload)
                rows = [(f.uptime_ms, raw)]
            elif f.kind == TYPE and f.flags == 1:
                try:
                    sensor, rows = unpack(f.payload, f.uptime_ms)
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
