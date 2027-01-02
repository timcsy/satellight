import os, json, tempfile, unittest, time
from pathlib import Path
from unittest.mock import patch
from station import Station, Run, DEFAULT, COMMANDS
from telemetry import Simulator, packet, POWER
from server import export


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.s = Station(self.root)
        self.addCleanup(self.s.start, "idle")

    def test_scenarios(self):
        self.s.start("sim")
        run = self.s.run
        sim = Simulator()
        for i, scene in enumerate(
            [
                "normal",
                "nofix",
                "saturation",
                "gap",
                "duplicate",
                "unknown",
                "crc",
                "version",
                "truncated",
                "normal",
            ]
        ):
            run.ingest(sim.tick(scene), 100 + i)
            d = run.latest
            if i == 0:
                self.assertTrue(set(POWER) <= d["v"].keys())
                self.assertEqual(d["v"]["latitude"], 22.9999)
                self.assertEqual(d["v"]["mode"], 2)
                self.assertEqual(d["v"]["az"], 16384)
            if i == 1:
                self.assertFalse(d["v"]["fix"])
                self.assertEqual(d["v"]["latitude"], 22.9999)
            if i == 2:
                self.assertEqual(d["v"]["TopQuality"], 3)
        for k in ["duplicate", "gap", "unknown", "crc", "version", "discarded_bytes"]:
            self.assertGreater(d["stats"][k], 0)
        self.assertTrue(d["v"]["fix"])
        for i in range(6):
            run.ingest(sim.tick("stale"), 112 + i)
        self.assertEqual(run.latest["t"] - run.latest["ts"]["Tout"], 6)
        for i in range(6):
            run.ingest(sim.tick("silent"), 118 + i)
        self.assertEqual(run.latest["rx_age"], 6)
        self.s.control({"scene": "storage", "step": True})
        with self.assertRaises(OSError):
            self.s.cycle()

    def test_rotation_replay(self):
        run = Run(self.root / "run", dict(DEFAULT, limit=600, seconds=180), "sim")
        sim = Simulator()
        source = b""
        for t in [0, 1, 2, 183, 184]:
            data = sim.tick()
            source += data
            run.ingest(data, t)
        run.close()
        self.assertEqual(run.cap.n, 3)
        self.assertEqual((run.path / "rx.bin").read_bytes(), source)
        segments = b"".join(p.read_bytes() for p in sorted(run.path.glob("br-*")))
        self.assertEqual(segments, source)
        other = Run(self.root / "copy", DEFAULT, "sim")
        for chunk in range(0, len(source), 17):
            other.ingest(source[chunk : chunk + 17], chunk)
        other.close()
        for k in ["v", "stats", "types", "total", "seq"]:
            self.assertEqual(other.latest[k], run.latest[k])

    def test_archive_and_config(self):
        cfg = dict(
            DEFAULT,
            fields=[
                dict(
                    kind=i,
                    offset=j,
                    scale=0.01,
                    bias=0,
                    format="H",
                    group="test",
                    unit="V",
                    label="field",
                    precision=2,
                    width=1,
                    space=0,
                )
                for i in range(30)
                for j in range(30)
            ],
        )
        self.s.control({"config": cfg, "mode": "sim", "paused": True})
        self.assertEqual(Station(self.root).cfg, cfg)
        self.s.cycle()
        self.assertEqual(self.s.run.num, 0)
        self.s.control({"step": True, "commands": COMMANDS})
        self.s.cycle()
        self.s.cycle()
        self.assertEqual(self.s.run.num, 1)
        db = self.s.run.db
        self.assertEqual(len(export(db, "tx").splitlines()), 9)
        for k in ["gps", "data", "frames"]:
            self.assertGreater(len(export(db, k).splitlines()), 1)
        self.assertEqual(len(export(db, "error").splitlines()), 1)
        self.s.start("idle")
        with self.assertRaises(ValueError):
            self.s.control({"commands": ["NOP"]})

    def test_long_flight(self):
        self.s.start("sim")
        run = self.s.run
        sim = Simulator()
        for i in range(1801):
            run.ingest(sim.tick(), i)
        self.assertEqual(run.latest["total"], 1801 * 11 + 1)
        self.assertEqual(run.latest["v"]["altitude_msl_m"], 15)
        self.assertEqual(
            run.db.execute("select count(*) from trail").fetchone()[0], 1801
        )
        self.assertEqual(run.latest["stats"], {})
        self.assertEqual(
            json.loads(
                run.db.execute("select s from samples where id=1").fetchone()[0]
            )["id"],
            1,
        )

    @unittest.skipUnless(os.name == "posix", "Requires PTY")
    def test_serial_reopen(self):
        import pty

        master, slave = pty.openpty()
        self.addCleanup(os.close, slave)
        self.addCleanup(os.close, master)
        port = os.ttyname(slave)
        with patch("station.ports", return_value=[port]):
            self.s.control({"config": dict(DEFAULT, port=port), "mode": "serial"})
        self.s.cycle()
        sim = Simulator()
        expected = b""
        for i in range(2):
            data = sim.tick()
            expected += data
            os.write(master, data)
            for _ in range(20):
                time.sleep(0.01)
                self.s.cycle()
                if self.s.run.cap.raw.tell() == len(expected):
                    break
            self.assertEqual(self.s.run.cap.raw.tell(), len(expected))
            self.s.port.close()
            self.s.cycle()
            self.assertTrue(self.s.error)
            self.s.retry = 0
            self.s.cycle()
            self.assertTrue(self.s.port.is_open)
        self.assertNotIn("Vbatt", self.s.run.dec.values)
        self.assertIn("ADC1", self.s.run.dec.values)
        self.assertEqual((self.s.run.path / "rx.bin").read_bytes(), expected)
        with self.assertRaises(ValueError):
            self.s.control({"commands": ["NOP"]})

    def test_raw_tail_and_malformed(self):
        run = Run(self.root / "tail", DEFAULT, "serial")
        stream = packet(32, b"x", 0, 0) + packet(32, bytes(20), 1, 1, 4) + b"SL\x01\x10"
        run.ingest(stream, 100)
        self.assertEqual(run.latest["stats"]["malformed"], 1)
        self.assertEqual(run.latest["stats"]["invalid"], 1)
        run.close()
        self.assertEqual(run.rx.counts["truncated"], 1)
        self.assertEqual((run.path / "rx.bin").read_bytes(), stream)

    def test_backlog(self):
        from unittest.mock import MagicMock

        self.s.start("sim")
        self.s.mode = "serial"
        self.s.port = MagicMock(in_waiting=5000)
        self.s.port.read.return_value = Simulator().tick()
        self.s.cycle()
        self.assertEqual(self.s.status()["peak"], 5000)
        self.assertIn("5000", export(self.s.run.db, "error").decode("utf-8"))
