"""Cross-language checks using the production C++ sender and station decoder."""

import csv
import io
import itertools
import random
import shutil
import struct
import tempfile
import unittest
import zipfile
from pathlib import Path

from br_export import export_folder
from compression_demo import compile_sender, encode, simulate
from receiver import Receiver
from station import DEFAULT, Run
from telemetry import Decoder, packet
from temperature_batch import PACKED, export, unpack


def read(blob):
    rx = Receiver(io.BytesIO())
    (frame,) = rx.feed(blob, eof=True)
    assert not rx.counts
    return frame


def best_size(rows):
    def bits(values):
        return max(2 * v if v >= 0 else -2 * v - 1 for v in values).bit_length()

    def diff(values):
        return [b - a for a, b in itertools.pairwise(values)]

    times, values = zip(*rows)
    dt = [x & 0xFFFFFFFF for x in diff(times)]
    time_bits = (max(dt) - min(dt)).bit_length() * len(dt)
    d = diff(values)
    costs = [
        26 + len(d) * (3 if min(d) >= -128 and max(d) <= 127 else 4),
        30 + (time_bits + 16 * len(d) + 7) // 8,
        30 + (time_bits + bits(d) * len(d) + 7) // 8,
    ]
    if len(d) > 1:
        costs.append(32 + (time_bits + bits(diff(d)) * (len(d) - 1) + 7) // 8)
    return min(costs)


@unittest.skipUnless(shutil.which("c++"), "C++ required")
class PackedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.exe = compile_sender(Path(tmp.name))

    def test_full_flight(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = simulate(self.exe, Path(tmp))
            self.assertEqual(report["samples"], 5403)
            for n in [5, 16]:
                sizes = report[str(n)]
                self.assertLessEqual(
                    sizes["AUTO"],
                    min(sizes[k] for k in ["DELTA", "PACKED_DELTA", "DELTA_OF_DELTA"]),
                )

    def test_all_sizes(self):
        rng = random.Random(20270101)
        cases = []
        for n in range(2, 33):
            for trial in range(24):
                t = 0xFFFFFF00
                rows = []
                x = rng.randint(-20000, 20000)
                for i in range(n):
                    t = (
                        t
                        + [0, 100, rng.randrange(100, 104), rng.randrange(0, 2000)][
                            trial % 4
                        ]
                    ) & 0xFFFFFFFF
                    v = [
                        x,
                        x + i * 59,
                        x + i * i,
                        32767 if i % 2 else -32768,
                        x + rng.randint(-5, 5),
                        rng.randint(-32768, 32767),
                    ][trial // 4]
                    rows.append((t, v))
                for mode in range(4):
                    cases.append((mode, 18 + trial % 3, rows))
        wires = encode(self.exe, cases)
        self.assertEqual(len(wires), 2976)
        for (mode, sid, rows), wire in zip(cases, wires, strict=True):
            f = read(wire)
            self.assertEqual((f.flight_id, f.sequence, f.flags), (123, 0xFFFFFFFF, 1))
            self.assertEqual(unpack(f.payload, f.uptime_ms, f.kind), (sid, rows))
            if mode == 3:
                self.assertEqual(len(wire), best_size(rows))
            if mode == 0:
                self.assertEqual(f.kind, 226)
            if mode == 2 and len(rows) > 2:
                self.assertEqual((f.kind, f.payload[2]), (227, 2))

    def test_quality_timeouts_csv(self):
        rows = [(0, 1), (0, 1), (3, None), (4, -32768), (65539, 32767), (65540, None)]
        stream = encode(self.exe, [(3, 19, rows)])
        self.assertEqual([read(b).sequence for b in stream], [0xFFFFFFFF, 0, 1, 2, 3])
        out = io.StringIO()
        self.assertFalse(export(io.BytesIO(b"".join(stream)), out))
        records = list(csv.DictReader(io.StringIO(out.getvalue())))
        self.assertEqual(
            [
                (int(r["uptime_ms"]), int(r["centi_C"]) if r["centi_C"] else None)
                for r in records
            ],
            rows,
        )
        self.assertEqual([int(r["flags"]) for r in records], [1, 1, 4, 1, 1, 4])

    def test_loss_and_station(self):
        rows = [(100 * i, 2600 + 5 * i) for i in range(16)]
        f = read(encode(self.exe, [(3, 18, rows)])[0])
        self.assertEqual((f.kind, f.payload[2]), (PACKED, 2))

        def make(i):
            return packet(PACKED, f.payload, i, i * 1600 + 1500)

        broken = bytearray(make(1))
        broken[21] ^= 1
        data = make(0) + broken + make(3)
        rx = Receiver(io.BytesIO())
        frames = []
        for j in range(0, len(data), 7):
            frames += rx.feed(data[j : j + 7])
        self.assertEqual([r.sequence for r in frames], [0, 3])
        self.assertEqual(rx.counts["crc"], 1)
        d = Decoder(True)
        for r in frames:
            d.consume(r, 0)
        self.assertEqual(d.stats["gap"], 2)
        self.assertEqual(d.values["Tin"], 26.75)
        out = io.StringIO()
        export(io.BytesIO(data), out)
        self.assertEqual(len(out.getvalue().splitlines()), 33)
        with tempfile.TemporaryDirectory() as tmp:
            run = Run(Path(tmp) / "pack-sim", DEFAULT, "sim")
            try:
                run.ingest(data, 1800000000)
            finally:
                run.close()
            self.assertEqual((run.path / "rx.bin").read_bytes(), data)
            with zipfile.ZipFile(io.BytesIO(export_folder(run.path, 1))) as z:
                rx = next(n for n in z.namelist() if "SerialPortRx" in n)
                self.assertEqual(z.read(rx), b"$Temp,26.75\r\n" * 2)


class InvalidTests(unittest.TestCase):
    def test_invalid(self):
        valid = struct.pack("<BBBBBHhB", 18, 3, 1, 0, 2, 100, 32767, 0)
        self.assertEqual(unpack(valid, 200, PACKED)[1][-1], (200, 32767))
        for data in [
            valid[:-1],
            valid + b"x",
            valid[:-1] + b"\x80",
            valid[:-1] + b"\x02",
            valid[:2] + b"\x04" + valid[3:],
            valid[:5] + b"\xff\xff" + valid[7:],
            valid[:3] + b"\x11" + valid[4:],
            valid[:1] + b"\x21" + valid[2:],
        ]:
            with self.assertRaises(ValueError):
                unpack(data, 200, PACKED)
