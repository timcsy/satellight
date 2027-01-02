"""Type-I HARQ, GPS scheduling and simplex transition regressions."""

import shutil
import tempfile
import unittest
from pathlib import Path

import recovery as rec
import test_arq
import test_recovery
from receiver import GNSS, Frame
from telemetry import Decoder


class Hybrid(unittest.TestCase):
    def test_group_lengths(self):
        for n in (6, 10, 12):
            source = [
                Frame(126, 1, 3, (i - 2) & rec.MASK, i, bytes([i]) * (i + 1))
                for i in range(n)
            ]
            parity = bytearray(21 + n)
            for f in source:
                for i, b in enumerate(rec.wire(f)):
                    parity[i] ^= b
            p = Frame(230, 1, 3, n - 2, n, bytes([n]) + parity)
            for missing in source:
                received = [p] + [f for f in source if f != missing]
                recovered, stats = rec.rebuild(received)
                self.assertEqual(stats["fec"], 1)
                self.assertEqual([f for _, f, _, _ in recovered], source)
                fb = rec.SelectiveFeedback()
                for f in received:
                    fb.observe(f)
                self.assertEqual(fb.status()["fec"], 1)
            self.assertEqual(rec.rebuild([p] + source[2:])[1]["fec"], 0)
        invalid = Frame(230, 1, 3, 12, 0, bytes(29))
        self.assertEqual(rec.rebuild([invalid])[1]["bad_parity"], 1)

    def test_gps_copy_deadline(self):
        dec = Decoder(True)
        gps = Frame(
            32,
            1,
            2,
            1,
            0xFFFFFF00,
            GNSS.pack(1, 230000000, 1200000000, 1500, 1, 12, 86),
        )

        def copy(seq, t):
            return Frame(229, 1, 2, seq, t, b"\x03" + rec.wire(gps))

        dec.consume(copy(2, 100), 1)
        self.assertEqual(dec.values["latitude"], 23)
        self.assertEqual(dec.fast_gps_samples, 1)
        dec.consume(copy(3, 200), 2)
        self.assertEqual(dec.times["latitude"], 1)
        newer = Frame(
            32, 1, 2, 4, 240, GNSS.pack(2, 240000000, 1210000000, 1550, 1, 11, 80)
        )
        dec.consume(newer, 3)
        dec.consume(copy(5, 300), 4)
        self.assertEqual(dec.values["latitude"], 24)
        self.assertEqual(dec.fast_gps_samples, 1)
        stale = Decoder(True)
        stale.consume(copy(6, 800), 1)
        self.assertNotIn("latitude", stale.values)
        self.assertEqual(stale.stats["malformed"], 1)
        direct = Decoder(True)
        direct.consume(gps, 0)
        direct.consume(copy(2, 100), 1)
        self.assertEqual(direct.fast_gps_samples, 0)

    def test_blind_history_only(self):
        p = bytes.fromhex("03 11 01 10 00 00 20 cd 8b 01 00")
        latest = Frame(228, 1, 3, 1, 200, p)
        older = Frame(rec.BLIND, 1, 3, 2, 100, p[:-4] + bytes(4))
        repeat = Frame(rec.HISTORICAL, 1, 3, 3, 100, older.payload)
        dec = Decoder(True)
        dec.consume(latest, 1)
        dec.consume(older, 2)
        self.assertEqual(dec.values["Pa"], 101325)
        records, stats = rec.rebuild([latest, older, repeat])
        self.assertEqual(stats["copies"], 1)
        self.assertEqual(
            [(row[4], row[6]) for row in rec.timeline(records)],
            [(100, "simplex"), (200, "live")],
        )

    @unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
    def test_failover_and_return(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            src = test_recovery.prepare(d)
            lost, returned, no_ack, restored = test_arq.measure(
                d, src, [(768, 10, 20, 1, v) for v in (100, 101, 102, 103)], (55,)
            )
            self.assertEqual(
                (lost["transitions"], lost["recoveries"], lost["pages"]), (1, 0, 0)
            )
            for r in (lost, returned, no_ack, restored):
                self.assertGreater(r["gps_live_pct"], 50)
                self.assertGreater(r["event_pct"], 80)
                self.assertGreater(r["blind_frames"], 0)
                self.assertEqual(r["gps_replaced"], 0)
            self.assertGreater(no_ack["transitions"], no_ack["recoveries"])
            for r in (returned, restored):
                self.assertEqual(r["transitions"], r["recoveries"])
                self.assertGreater(r["ack"], 0)

    @unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
    def test_adaptive_airtime(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            src = test_recovery.prepare(d)
            old, new, normal, unchanged, _, resumed = test_arq.measure(
                d, src, [(768, 0, 0, 1, v) for v in (100, 0, 101)], (55, 119)
            )
            for key in ("tx_B", "repeated_B", "packets"):
                self.assertLess(new[key], old[key])
            for key in ("event_pct", "gps_display_pct"):
                self.assertEqual(new[key], 100)
            self.assertEqual(new["gps_replaced"], 0)
            self.assertGreater(new["eff_pct"], old["eff_pct"])
            self.assertEqual(normal, {**unchanged, "mode": 55})
            self.assertGreater(resumed["recoveries"], 0)
            self.assertEqual(resumed["recoveries"], resumed["transitions"])
