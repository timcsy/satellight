"""Run as a script with a destination folder for the 30-minute replay."""

from dataclasses import replace
import io
import math
import random
import shutil
import statistics
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from collections import Counter, defaultdict
from pathlib import Path
import sensor_stream as ss
from receiver import Receiver, GNSS
from telemetry import Simulator, Decoder, packet


def build(folder):
    base = Path(__file__).resolve().parent
    exe = folder / "replay.exe"
    subprocess.run(
        [
            "c++",
            "-std=c++11",
            "-O2",
            "-I",
            str(base.parent / "ground-station-wasm/dist/arduino/SateLink/src"),
            str(base / "sensor_replay.cpp"),
            "-o",
            str(exe),
        ],
        check=True,
    )
    return exe


def frames(data):
    rx = Receiver(io.BytesIO())
    out = []
    for i in range(0, len(data), 4096):
        out.extend(rx.feed(data[i : i + 4096]))
    out.extend(rx.feed(b"", eof=True))
    assert not rx.counts, rx.counts
    return out


def simulation(seconds):
    sim = Simulator()
    rows = []
    other = []
    rng = random.Random(12345)
    for s in range(seconds):
        for f in frames(sim.tick("nofix" if s % 211 == 13 else "normal")):
            if f.kind == 32:
                rows.append((1, s * 1000, 1, GNSS.unpack(f.payload)))
            elif f.kind == 48:
                # Independent legacy IMU fixture, not the E4 sensor at ID 48.
                other.append(
                    replace(f, payload=f.payload[:1] + b"\x32" + f.payload[2:])
                )
            elif f.kind != 34:
                other.append(f)
        for k, hz in enumerate([5, 4, 50, 25], 2):
            for j in range(hz):
                t = s * 1000 + j * 1000 // hz + rng.randrange(3)
                a = t / 1000
                h = 15 + max(0, min(a * 5, (1800 - a) * 8))

                def noise():
                    return rng.randint(-8, 8)

                if k == 2:
                    v = (round(h * 100) + noise(),)
                elif k == 3:
                    v = (round(101325 * math.exp(-h / 8400)) + noise(),)
                elif k == 4:
                    v = (round(400 * math.sin(a)) + noise(), noise(), 16384 + noise())
                else:
                    v = (noise(), round(330 * math.cos(a)) + noise(), 250 + noise())
                rows.append((k, t, 4 if j == 0 and s % 307 == 17 else 1, v))
    return sorted(rows, key=lambda r: r[1]), other


def prepare(rows):
    data = bytearray()
    expected = defaultdict(list)
    for k, t, q, v in rows:
        data.extend(
            struct.pack(
                "<10I", k, t, q, *(x & 0xFFFFFFFF for x in v), *([0] * (7 - len(v)))
            )
        )
        expected[k].append((t, q, v))
    return data, expected


def check(exe, inputs, mode, repeat=1):
    data, expected = inputs
    times = []
    for _ in range(repeat):
        p = subprocess.run(
            [str(exe), str(mode)], input=data, capture_output=True, check=True
        )
        times.append(int(p.stderr))
    fs = frames(p.stdout)
    start = time.perf_counter()
    decoded = [ss.unpack(f.payload, f.uptime_ms) for f in fs]
    elapsed = time.perf_counter() - start
    actual = defaultdict(list)
    sizes = Counter()
    for i, (f, (k, s, rows)) in enumerate(zip(fs, decoded)):
        assert (f.kind, f.sequence, f.flight_id, s) == (
            228,
            i,
            1,
            [0, 32, 33, 17, 48, 48][k],
        )
        sizes[k] += 21 + len(f.payload)
        actual[k].extend((t, f.flags, v) for t, v in rows)
    assert actual == expected
    return fs, sizes, statistics.median(times) / 1e6, elapsed * 1000


@unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
class Streams(unittest.TestCase):
    def test_station_exports(self):
        from station import Run, DEFAULT
        from server import export
        from br_export import select_frames

        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            rows, _ = simulation(8)
            fs, *_ = check(build(root), prepare(rows), 4)
            run = Run(root / "test-sim", DEFAULT, "sim")
            try:
                for f in fs:
                    run.ingest(
                        packet(f.kind, f.payload, f.sequence, f.uptime_ms, f.flags),
                        1800000000 + f.uptime_ms / 1000,
                    )
                self.assertEqual(
                    len(export(run.db, "sensors").splitlines()), len(rows) + 1
                )
                self.assertEqual(len(export(run.db, "gps").splitlines()), 9)
                self.assertEqual(
                    sum(
                        32 in bucket
                        for _, bucket in select_frames(run.db, 1, 18, {}, Counter())
                    ),
                    2,
                )
            finally:
                run.close()

    def test_roundtrip(self):
        with tempfile.TemporaryDirectory() as d:
            exe = build(Path(d))
            rows, _ = simulation(19)
            for k, (_, widths) in ss.SCHEMA.items():
                for i in range(31):
                    v = tuple(
                        (-(1 << (-w - 1)) if w < 0 else 0)
                        if i % 3 == 0
                        else (1 << (abs(w) - (w < 0))) - 1
                        for w in widths
                    )
                    rows.append((k, (0xFFFFFF00 + i * 51) & 0xFFFFFFFF, 1, v))
            inp = prepare(rows)
            results = [check(exe, inp, m) for m in [-1, 0, 1, 2, 3, 4]]
            fs, sizes, *_ = results[-1]
            for k in sizes:
                self.assertLessEqual(sizes[k], min(r[1][k] for r in results))
            dec = Decoder(True)
            for f in fs:
                dec.consume(f, 1)
            self.assertFalse(dec.stats["malformed"])
            self.assertTrue(
                {"latitude", "Pa", "ax", "gz", "independent_msl_m"} <= dec.values.keys()
            )
            wire = [
                packet(f.kind, f.payload, f.sequence, f.uptime_ms, f.flags)
                for f in fs[:3]
            ]
            rx = Receiver(io.BytesIO())
            good = rx.feed(
                wire[0] + wire[1][:-1] + bytes([wire[1][-1] ^ 1]) + wire[2], eof=True
            )
            self.assertEqual(good, [fs[0], fs[2]])
            self.assertEqual(rx.counts["crc"], 1)
            for bad in (
                b"",
                fs[0].payload[:-1],
                fs[0].payload + b"x",
                fs[0].payload[:3] + b"\xff",
            ):
                with self.assertRaises(ValueError):
                    ss.unpack(bad, 0)


def run(dest):
    dest.mkdir(parents=True, exist_ok=True)
    rows, other = simulation(1800)
    inp = prepare(rows)
    (dest / "input.u32").write_bytes(inp[0])
    print(
        len(rows), "samples; unchanged bytes", sum(21 + len(f.payload) for f in other)
    )
    with tempfile.TemporaryDirectory() as d:
        exe = build(Path(d))
        for m in [-1, 0, 2, 3, 4]:
            fs, sizes, enc, dec = check(exe, inp, m, 5)
            mixed = sorted(other + fs, key=lambda f: f.uptime_ms)
            wire = b"".join(
                packet(f.kind, f.payload, i, f.uptime_ms, f.flags)
                for i, f in enumerate(mixed)
            )
            station = Decoder(True)
            for f in frames(wire):
                station.consume(f, f.uptime_ms / 1000)
            assert not (set(k for k, v in station.stats.items() if v) - {"invalid"}), (
                station.stats
            )
            print(
                m, len(wire), dict(sorted(sizes.items())), round(enc, 2), round(dec, 2)
            )
            if m in (-1, 4):
                (dest / ("auto.bin" if m == 4 else "single.bin")).write_bytes(wire)
            if m == 4:
                with (dest / "samples.csv").open("w", newline="") as stream:
                    ss.export(frames(wire), stream)


if __name__ == "__main__":
    run(Path(sys.argv[1]))
