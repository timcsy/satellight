import json
import os
import sqlite3
import struct
import tempfile
import time
import unittest
from unittest.mock import patch

from archive import load
from receiver import GNSS
from server import export
from station import DEFAULT, Station, check
from telemetry import POWER, Simulator, packet


def field(kind, sensor, offset, fmt="H", scale=1, bias=0):
    return dict(
        kind=kind,
        sensor=sensor,
        offset=offset,
        format=fmt,
        version=1,
        label="value",
        group="test",
        precision=4,
        width=2,
        space=4,
        unit="V",
        scale=scale,
        bias=bias,
    )


GGA = b"$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47\r\n"
LEGACY = GGA + b"$Temp,25.5,\r\n$ADC,5,7.8,6.1,1.2,3.3,5,3.2,\r\n$UNKNOWN,42,\n"


class Parity(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.st = Station(tmp.name)
        self.addCleanup(self.st.start, "idle")

    def imported(self, mode, source):
        name = load(self.st, mode, source)
        root = self.st.root / name
        self.assertEqual((root / "rx.bin").read_bytes(), source)
        db = sqlite3.connect(root / "events.db")
        self.addCleanup(db.close)
        return db, json.loads(
            db.execute("select s from samples order by id desc limit 1").fetchone()[0]
        )

    def test_same_physics(self):
        self.st.cfg = dict(DEFAULT, calibration=[[0.01, 0]] * 7)
        db, a = self.imported("legacy", LEGACY)
        self.assertEqual(a["stats"]["unknown"], 1)
        self.assertIn(b"12:35:19", export(db, "gps"))
        bdata = packet(32, GNSS.pack(0, 481173000, 115166667, 54540, 1, 8, 90), 1, 0)
        bdata += packet(35, struct.pack("<Bh", 18, 2550), 2, 0)
        bdata += packet(
            64,
            b"\x07"
            + b"".join(
                struct.pack("<BHH", i, 0, v)
                for i, v in enumerate([500, 780, 610, 120, 330, 500, 320])
            ),
            3,
            0,
        )
        _, b = self.imported("binary", bdata)
        for k in POWER + [
            "Tin",
            "latitude",
            "longitude",
            "altitude_msl_m",
            "satellites",
            "hdop",
            "fix_quality",
        ]:
            self.assertAlmostEqual(a["v"][k], b["v"][k], places=6, msg=k)

    def test_missing_and_bad_gga(self):
        _, r = self.imported(
            "legacy", GGA + b"$ADC,1,,2,\n" + GGA.replace(b"*47", b"*99")
        )
        self.assertEqual(r["v"]["fix"], 0)
        self.assertEqual(r["stats"]["malformed"], 1)
        self.assertIsNone(r["v"]["Vbatt"])
        self.assertGreater(r["v"]["latitude"], 0)

    def test_import_failure_isolated(self):
        self.st.start("sim")
        before = self.st.sessions()
        for mode in ("legacy", "binary"):
            with self.assertRaises(ValueError):
                load(self.st, mode, b"not a flight")
        self.assertEqual(before, self.st.sessions())
        self.st.cycle()
        self.assertEqual(self.st.run.num, 1)

    def test_import_same_as_capture(self):
        sim = Simulator()
        raw = b"".join(
            sim.tick(scene)
            for scene in ["normal", "crc", "gap", "duplicate", "unknown", "normal"]
        )
        db, r = self.imported("binary", raw)
        self.assertEqual(db.execute("select count(*) from trail").fetchone()[0], 6)
        self.assertEqual(r["total"], 68)
        self.assertEqual(r["stats"]["crc"], 1)
        self.assertEqual(r["stats"]["duplicate"], 1)
        self.assertEqual(r["stats"]["unknown"], 1)
        self.assertEqual(r["v"]["altitude_msl_m"], 40)

    def test_multi_id_and_reorder(self):
        self.st.cfg = dict(
            DEFAULT,
            fields=[
                field(35, 18, 1, "h", 0.01),
                field(35, 19, 1, "h", 0.01),
                field(64, 1, 3, "H", 0.1, 2),
            ],
        )
        self.st.start("sim")
        run = self.st.run
        data = packet(35, struct.pack("<Bh", 18, 1010), 1, 0) + packet(
            35, struct.pack("<Bh", 19, -230), 2, 0
        )
        data += packet(64, b"\x02" + struct.pack("<BHHBHH", 1, 0, 200, 0, 0, 10), 3, 0)
        run.ingest(data, 1)
        for i, value in enumerate([10.1, -2.3, 22]):
            self.assertAlmostEqual(run.latest["v"]["custom." + str(i)], value)
        self.st.control({"config": dict(DEFAULT, fields=[])})
        run.ingest(b"", 2)
        rows = list(
            run.db.execute("select first_id,config from settings order by first_id")
        )
        self.assertEqual([len(json.loads(c)["fields"]) for _, c in rows], [3, 0])

    def test_timer_without_traffic(self):
        self.st.start("sim")
        self.st.cycle()
        cap = self.st.run.cap
        cap.rotate(cap.start + 180)
        self.assertIsNone(cap.seg)
        self.assertEqual(cap.n, 1)

    def test_storage_fault_recovery(self):
        self.st.start("sim")
        self.st.run.cfg["port"] = "TEST"
        self.st.cfg = dict(DEFAULT, port="TEST")
        self.st.mode = "serial"
        from unittest.mock import MagicMock

        self.st.port = MagicMock(in_waiting=1)
        self.st.port.read.return_value = b"x"
        with (
            patch.object(self.st.run.cap, "write", side_effect=OSError("disk full")),
            patch.object(self.st.stop, "wait", side_effect=[False, True]),
        ):
            self.st.worker()
        self.assertEqual(self.st.mode, "fault")
        self.assertIn("disk full", self.st.error)
        with patch("station.ports", return_value=["TEST"]):
            self.st.control({"recover": True})
        self.assertEqual(self.st.mode, "serial")
        self.assertEqual(len(self.st.sessions()), 2)

    def test_900_values(self):
        cfg = dict(
            DEFAULT,
            fields=[field(k, -1, i, "B") for k in range(128, 158) for i in range(30)],
        )
        check(cfg)
        self.st.cfg = cfg
        self.st.start("sim")
        self.st.run.ingest(
            b"".join(packet(k, bytes(range(30)), k, 0) for k in range(128, 158)), 0
        )
        v = self.st.run.latest["v"]
        self.assertEqual(
            [v["custom." + str(i)] for i in range(900)], list(range(30)) * 30
        )

    @unittest.skipUnless(os.name == "posix", "Requires PTY")
    def test_burst(self):
        import pty
        import threading

        master, slave = pty.openpty()
        self.addCleanup(os.close, slave)
        self.addCleanup(os.close, master)
        port = os.ttyname(slave)
        with patch("station.ports", return_value=[port]):
            self.st.control(
                {
                    "config": dict(DEFAULT, port=port, baud=115200, limit=32000),
                    "mode": "serial",
                }
            )
        self.st.cycle()
        sim = Simulator()
        data = b"".join(sim.tick() for _ in range(400))
        thread = threading.Thread(target=self.st.worker, daemon=True)
        thread.start()
        try:
            start = time.monotonic()
            pos = 0
            os.set_blocking(master, False)
            while time.monotonic() - start < 15:
                if pos < len(data):
                    try:
                        pos += os.write(master, data[pos : pos + 4096])
                    except BlockingIOError:
                        pass
                if self.st.run.cap.raw.tell() >= len(data):
                    break
                time.sleep(0.001)
        finally:
            self.st.stop.set()
            thread.join(5)
        run = self.st.run
        self.st.start("idle")
        self.assertEqual(len(data), (run.path / "rx.bin").stat().st_size)
        self.assertTrue((run.path / "rx.bin").read_bytes() == data)
        self.assertTrue(
            b"".join(x.read_bytes() for x in sorted(run.path.glob("br-*"))) == data
        )
        self.assertEqual(run.latest["total"], 4401)
        self.assertFalse(run.latest["stats"])
        print("PTY burst", len(data), "bytes", run.cap.n, "segments")

    def test_buffer_pressure(self):
        from unittest.mock import MagicMock

        from serial_buffer import BufferedPort

        device = MagicMock(in_waiting=64)
        data = bytearray(range(64))

        def read(n):
            out = data[:n]
            del data[:n]
            return bytes(out)

        device.read.side_effect = read
        port = BufferedPort(device, capacity=16)
        self.addCleanup(port.close)
        captured = b""
        for _ in range(4):
            for i in range(200):
                if port.in_waiting == 16:
                    break
                time.sleep(0.001)
            captured += port.read(16)
        self.assertEqual(captured, bytes(range(64)))
        self.assertEqual(port.peak, 16)
        self.assertEqual(port.full, 4)

    def test_workshop_settings(self):
        from server import MAP, maps

        root = MAP.parent / "Monitor"
        if not root.exists():
            self.skipTest("Local workshop resources not installed")
        monitor = [
            line.split(",")
            for line in (root / "br_monitor.cfg").read_text().splitlines()
            if line.startswith("$")
        ]
        self.assertEqual(
            [(x[0], int(x[1]), float(x[2]), float(x[3]), x[4], x[5]) for x in monitor],
            [("$Temp", 2, 1, 0, "C", "Temperature")]
            + [("$ADC", i + 2, 1, 0, "V", name) for i, name in enumerate(POWER)],
        )
        self.assertEqual(
            [
                line.split(",")[0]
                for line in (root / "br_counter.cfg").read_text().splitlines()
                if line.startswith("$")
            ],
            ["$GPGGA", "$ADC", "$Temp"],
        )
        self.assertEqual(len(maps()), 9)
        self.assertEqual(maps()["NCKU_z14.bmp"], [22.9999, 120.2189, 14])
        self.assertEqual(maps()["Tainan_z16.bmp"], [23.1062, 120.2925, 16])
