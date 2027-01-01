"""Replay a simulated ascent, descent and recovery with the flight C++ library."""

import csv
from functools import lru_cache
import hashlib
import random
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from test_sensor_stream import frames, simulation, prepare
from sensor_stream import unpack
from telemetry import Decoder, packet


def build(dest):
    base = Path(__file__).resolve().parent
    subprocess.run(
        [
            "c++",
            "-std=c++11",
            "-O2",
            "-I",
            str(base.parent / "ground-station-wasm/dist/arduino/SateLink/src"),
            str(base / "radio_replay.cpp"),
            "-o",
            str(dest / "radio.exe"),
        ],
        check=True,
    )


def inputs(dest, seconds):
    rows, other = simulation(seconds)
    data, _ = prepare(rows)
    old = [packet(f.kind, f.payload, f.sequence, f.uptime_ms, f.flags) for f in other]
    records = [(r[1], data[i * 40 : i * 40 + 40]) for i, r in enumerate(rows)]
    records.extend(
        (f.uptime_ms, struct.pack("<4I24x", 0, f.uptime_ms, 1, len(b)) + b)
        for f, b in zip(other, old)
    )
    with (dest / "inputs.dat").open("wb") as file:
        for _, b in sorted(records, key=lambda pair: pair[0]):
            file.write(b)
    return rows, b"".join(old)


def identity(f):
    return (f.flight_id, f.uptime_ms, f.kind, f.flags, f.payload)


@lru_cache(maxsize=50000)
def counts(f):
    if f.kind != 228:
        return (0,) * 8
    k, _, rows = unpack(f.payload, f.uptime_ms)
    n = len(rows)
    motion = (
        sum(
            any(start <= t < start + 15000 for start in (1110410, 1140000, 1800000))
            for t, _ in rows
        )
        if k in (4, 5)
        else 0
    )
    env = sum(4000 <= t < 1107700 for t, _ in rows) if k in (2, 3) else 0
    return (
        n if k == 1 else 0,
        motion,
        env,
        n,
        *(n if k == i else 0 for i in range(2, 6)),
    )


def totals(fs):
    return tuple(map(sum, zip(*(counts(f) for f in fs))))


def run(dest, seconds, rates, losses):
    dest.mkdir(exist_ok=True, parents=True)
    build(dest)
    rows, old = inputs(dest, seconds)
    reference = None
    results = []
    means = []
    keep = {}

    for rate in rates:
        for adaptive in (0, 1):
            out = subprocess.check_output(
                [
                    str(dest.resolve() / "radio.exe"),
                    str(rate),
                    str(adaptive),
                    str(seconds * 1000),
                ],
                cwd=dest,
            )
            omitted, expired, count, phase = map(int, out.split())
            assert count == len(rows) and (seconds < 1800 or phase == 3)
            assert (dest / "legacy.bin").read_bytes() == old
            raw = (dest / "raw.bin").read_bytes()
            offered = (dest / "offered.bin").read_bytes()
            hashes = tuple(hashlib.sha256(b).hexdigest() for b in (raw, offered))
            if reference is None:
                reference = hashes
                raw_frames = frames(raw)
                assert len(raw_frames) == len(rows)
                for i, (f, (k, t, q, v)) in enumerate(zip(raw_frames, rows)):
                    assert (f.flight_id, f.sequence, f.flags, f.kind) == (1, i, q, 228)
                    assert unpack(f.payload, f.uptime_ms) == (
                        k,
                        [0, 32, 33, 17, 48, 48][k],
                        [(t, v)],
                    )
                del raw_frames
                source = frames(offered)
                orig = Counter(map(identity, source))
                full = totals(source)
                for channel in range(1, 6):
                    decoded = [
                        (t, f.flags, v)
                        for f in source
                        if f.kind == 228 and f.payload[0] == channel
                        for t, v in unpack(f.payload, f.uptime_ms)[2]
                    ]
                    assert decoded == [(t, q, v) for k, t, q, v in rows if k == channel]
                assert Counter(identity(f) for f in source if f.kind != 228) == Counter(
                    map(identity, frames(old))
                )
                print(
                    "samples",
                    count,
                    "legacy",
                    len(old),
                    "offered",
                    len(offered),
                    len(source),
                    "totals",
                    full,
                    flush=True,
                )
            assert hashes == reference
            wire = (dest / "tx.bin").read_bytes()
            tx = frames(wire)
            assert len(tx) + omitted + expired == len(source)
            assert not (Counter(map(identity, tx)) - orig)
            assert all(f.sequence == i for i, f in enumerate(tx))
            if rate:
                assert len(wire) <= rate * (seconds + 3)
            for loss in losses:
                rng = random.Random(2027)
                rx = [f for f in tx if rng.randrange(100) >= loss]
                decoder = Decoder(True)
                for f in rx:
                    decoder.consume(f, f.sequence)
                assert not any(
                    decoder.stats[key] for key in ("late", "duplicate", "malformed")
                )
                assert decoder.stats["gap"] == rx[-1].sequence - rx[
                    0
                ].sequence + 1 - len(rx)
                got = totals(rx)
                # Reuse the same 100 packet erasure traces for both policies.
                if loss not in keep:
                    keep[loss] = [100] * len(source)
                    if loss:
                        for seed in range(2027, 2127):
                            trace = random.Random(seed)
                            for i in range(len(source)):
                                keep[loss][i] -= trace.randrange(100) < loss
                weighted = [
                    sum(x * w for x, w in zip(col, keep[loss]))
                    for col in zip(*(counts(f) for f in tx))
                ]
                means.append(
                    [
                        rate or "variable",
                        "adaptive" if adaptive else "fifo",
                        loss,
                        *[round(x / n, 2) if n else 0 for x, n in zip(weighted, full)],
                    ]
                )

                summary = [
                    rate or "variable",
                    "adaptive" if adaptive else "fifo",
                    loss,
                    len(wire),
                    len(tx),
                    omitted,
                    expired,
                    len(tx) - len(rx),
                    *got,
                    *[round(100 * a / b, 2) if b else 0 for a, b in zip(got, full)],
                ]
                results.append(summary)
                if loss == 10:
                    print(summary, flush=True)
                if rate == 384 and adaptive and loss == 10:
                    (dest / "rx384-loss10.bin").write_bytes(
                        b"".join(
                            packet(f.kind, f.payload, f.sequence, f.uptime_ms, f.flags)
                            for f in rx
                        )
                    )
    with (dest / "metrics.csv").open("w", newline="") as file:
        w = csv.writer(file)
        w.writerow(
            "Bps policy loss_pct tx_bytes tx_frames omitted expired lost gps event_motion ascent_env samples height pressure accel gyro gps_pct event_pct env_pct samples_pct height_pct pressure_pct accel_pct gyro_pct".split()
        )
        w.writerows(results)
    with (dest / "mean100.csv").open("w", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(
            "Bps policy loss_pct gps_pct event_pct env_pct samples_pct height_pct pressure_pct accel_pct gyro_pct".split()
        )
        writer.writerows(means)
    (dest / "radio.exe").unlink()
    (dest / "tx.bin").replace(dest / "last-tx.bin")
    return results


@unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
class Radio(unittest.TestCase):
    def test_congestion(self):
        with tempfile.TemporaryDirectory() as d:
            results = run(Path(d), 60, [256, 1536], [0, 10])
            assert results[2][8] > results[0][8]
            assert results[-2][19] == 100


if __name__ == "__main__":
    run(Path(sys.argv[1]), 1860, [192, 384, 768, 1536, 0], [0, 10, 30])
