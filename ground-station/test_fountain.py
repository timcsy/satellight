"""Fountain integration, erased and corrupt symbols, and historical isolation."""

import shutil
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

import fountain
import recovery as rec
import test_arq
import test_recovery
from receiver import Frame
from telemetry import Decoder
from test_sensor_stream import frames


class FountainTest(unittest.TestCase):
    def test_independent_rows(self):
        for count in range(1, 17):
            samples = [bytes([i + 1]) * 119 for i in range(count)]
            g = fountain.Generation()
            got = {}
            for row in range(count + 4):
                code = bytes(119)
                for source, a in zip(samples, fountain.factors(row, count)):
                    code = fountain.xor(code, source.translate(fountain.TABLE[a]))
                got.update(g.add(row, count, code))
                self.assertEqual(g.add(row, count, code), [])
            self.assertEqual(got, dict(enumerate(samples)))

    def test_invalid(self):
        f = Frame(236, 1, 5, 6, 300, bytes(18))
        for payload in (
            b"",
            bytes(4) + b"\x10\x00" + bytes(12),
            bytes(5) + b"\x11" + bytes(12),
            bytes(18),
        ):
            records, stats = rec.rebuild([replace(f, payload=payload)])
            self.assertFalse(records)
            self.assertEqual(stats["malformed"], 1)

    @unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
    def test_real_encoder(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            src = test_recovery.prepare(d)
            old, new = test_arq.measure(d, src, [(768, 10, 20, 1, 100)], (119, 247))
            self.assertLess(new["repeated_B"], old["repeated_B"])
            self.assertLess(new["tx_B"], old["tx_B"])
            self.assertGreater(new["fountain"], 0)
            wire = frames((d / "rx-100-247.bin").read_bytes())
            symbols = [f for f in wire if f.kind == 236]
            direct = next(f for f in symbols if not f.payload[5])
            broken = replace(
                direct, payload=direct.payload[:-1] + bytes([direct.payload[-1] ^ 1])
            )
            self.assertEqual(rec.rebuild([broken])[1]["malformed"], 1)
            one = next(f for f in symbols if f.payload[5] > 1)
            self.assertEqual(rec.rebuild([one, one])[0], [])
            decoder = Decoder(True)
            decoder.consume(direct, 0)
            self.assertEqual(decoder.values, {})
            forward = rec.rebuild(symbols)[0]
            backward = rec.rebuild(reversed(symbols))[0]
            self.assertEqual(
                test_recovery.samples(forward), test_recovery.samples(backward)
            )
            self.assertTrue(test_recovery.samples(forward))

    @unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
    def test_interleaved_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            src = test_recovery.prepare(d)
            old, new = test_arq.measure(d, src, [(768, 10, 20, 1, 100)], (247, 759))
            self.assertLess(new["tx_B"], old["tx_B"])
            self.assertLess(new["repeated_B"], old["repeated_B"])
            self.assertGreater(new["fountain"], 0)
            wire = frames((d / "rx-100-759.bin").read_bytes())
            symbols = [f for f in wire if f.kind == rec.SLIDING]
            self.assertTrue(
                any(f.payload[5] == 192 and f.payload[4] >= 4 for f in symbols)
            )
            self.assertEqual(
                test_recovery.samples(rec.rebuild(symbols)[0]),
                test_recovery.samples(rec.rebuild(reversed(symbols))[0]),
            )
            decoder = Decoder(True)
            decoder.consume(symbols[0], 0)
            self.assertEqual(decoder.values, {})
            copy = next(f for f in wire if f.kind == rec.COPY and f.payload[0] == 4)
            original, via = rec.unwrap(copy)
            self.assertEqual(via, "gps_copy")
            for bad in (
                replace(copy, uptime_ms=(original.uptime_ms + 1001) & rec.MASK),
                replace(copy, payload=copy.payload[:-1]),
            ):
                with self.assertRaises(ValueError):
                    rec.unwrap(bad)

    def test_sliding_dimensions(self):
        for count in (1, 3, 16, 17, 191, 192):
            g = fountain.Generation(192)
            self.assertEqual(len(g.add(count - 1, 0, bytes(119), 0)), 1)
            with self.assertRaises(ValueError):
                g.add(count - 1, 0, bytes([1]) * 119, 0)
        for index, count in ((192, 0), (0, 193), (16, 16)):
            f = Frame(237, 1, 1, 0, 0, bytes([0, 0, 0, index, 0, count]) + bytes(12))
            self.assertEqual(rec.rebuild([f])[1]["malformed"], 1)

    def test_layered_bounds(self):
        for start, row, count in [
            (0, 64, 0),
            (1, 0, 8),
            (0, 0, 9),
            (0, 33, 8),
            (16, 128, 16),
            (192, 0, 0),
            (0, 129 | 64, 16),
        ]:
            f = Frame(
                rec.LAYERED, 1, 1, 1, 0, bytes([0, 0, 0, start, row, count]) + bytes(24)
            )
            self.assertEqual(rec.rebuild([f])[1]["malformed"], 1)

    @unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
    def test_layered_repair(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            src = test_recovery.prepare(d)
            (result,) = test_arq.measure(d, src, [(768, 10, 20, 1, 100)], (1783,))
            self.assertGreater(result["critical_pct"], 95)
            packets = frames((d / "rx-100-1783.bin").read_bytes())
            symbols = [p for p in packets if p.kind == rec.LAYERED]
            self.assertTrue(any(p.payload[4] & 128 for p in symbols))
            self.assertTrue(any(p.payload[4] & 64 for p in symbols))
            self.assertTrue(any(4 <= (p.payload[4] & 63) <= 15 for p in symbols))
            normal = rec.rebuild(symbols)[0]
            self.assertEqual(
                test_recovery.samples(normal),
                test_recovery.samples(rec.rebuild(reversed(symbols))[0]),
            )
            self.assertTrue(normal)
            decoder = Decoder(True)
            decoder.consume(symbols[0], 0)
            self.assertEqual(decoder.values, {})
            # A critical block can be recovered even if its systematic frames vanished.
            extra = [
                p for p in symbols if p.payload[5] and 4 <= (p.payload[4] & 63) <= 15
            ]
            critical, stats = rec.rebuild(extra)
            self.assertGreaterEqual(stats["fountain"], 8)
            self.assertFalse(
                test_recovery.samples(critical) - test_recovery.samples(normal)
            )
