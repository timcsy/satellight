import io
import json
import struct
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from archive import legacy_line
from br_export import br_gga_log, coordinate, export_folder, gga
from receiver import GNSS
from replay_br import compare, replay, validate
from station import DEFAULT, Run
from telemetry import Simulator, packet


class ExportTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)

    def setup_run(self, kind="sim", cfg=DEFAULT):
        return Run(self.root / ("test-" + kind), cfg, kind)

    def read(self, run, *args):
        run.close()
        with zipfile.ZipFile(io.BytesIO(export_folder(run.path, *args))) as z:
            z.extractall(self.root)
        return json.loads((self.root / "manifest.json").read_text()), validate(
            self.root
        )

    def test_temperature_batch(self):
        run = self.setup_run()
        payload = bytes.fromhex("12 03 01 47 0A 64 00 FF 64 00 02")
        run.ingest(packet(226, payload, 1, 300), 1800000000)
        self.assertEqual(run.dec.values["Tin"], 26.32)
        _, events = self.read(run, 1)
        self.assertEqual(events[0][1], b"$Temp,26.32\r\n")

    def test_workshop_lines(self):
        r = self.setup_run("serial", dict(DEFAULT, calibration=[[0.01, 0]] * 7))
        r.ingest(
            packet(35, struct.pack("<Bh", 18, 2631), 0, 0)
            + packet(
                64,
                b"\x07"
                + b"".join(
                    struct.pack("<BHH", i, 0, v)
                    for i, v in enumerate([800, 782, 15, 250, 330, 502, 330])
                ),
                1,
                0,
            ),
            1800000000,
        )
        meta, events = self.read(r)
        self.assertEqual(
            events, [(0, b"$Temp,26.31\r\n$ADC,8.00,7.82,0.15,2.50,3.30,5.02,3.30\r\n")]
        )
        self.assertEqual(meta["rx"], "Log/SerialPortRx20270115_16000000.log")
        self.assertFalse(meta["simulated"])

    def test_replay(self):
        r = self.setup_run()
        sim = Simulator()
        for i in range(361):
            r.ingest(sim.tick(), 1800000000 + i)
        meta, events = self.read(r, 5, 19)
        self.assertEqual(meta["segments"], 3)
        self.assertEqual(meta["counts"], dict(ADC=73, Temp=73, GPGGA=73))
        self.assertEqual(events[1][0], 5000)
        self.assertIn(b"$Temp,22.79", events[0][1])
        for _, batch in events:
            for line in batch.splitlines():
                self.assertIn(legacy_line(line)[0], [32, 35, 64])
        fake = io.BytesIO()
        with patch("replay_br.time.sleep"):
            replay(events, fake)
        self.assertEqual(fake.getvalue(), (self.root / meta["rx"]).read_bytes())
        self.assertTrue(compare(self.root, self.root / "Log"))
        self.assertEqual(
            next((self.root / "Log").glob("GPGGA*")).read_bytes(),
            b"".join(
                br_gga_log(x)
                for x in fake.getvalue().splitlines(True)
                if x.startswith(b"$GPGGA")
            ),
        )

        capture = self.root / "capture"
        capture.mkdir()
        for path in (self.root / "Log").glob("*.log"):
            if not path.name.startswith("SerialPortRx"):
                (capture / path.name).write_bytes(path.read_bytes())
        self.assertFalse(compare(self.root, capture))
        self.assertTrue(compare(self.root, capture, file_mode=True))
        next(capture.glob("BR_*")).unlink()
        self.assertFalse(compare(self.root, capture, file_mode=True))

    def test_gps_precision_and_invalid(self):
        self.assertEqual(coordinate(229999999, 2), "2300.0000")
        p = GNSS.pack(1800000000, -230000000, -1200000000, 1234, 1, 7, 80)
        msg = gga(p)
        self.assertIn(b"2300.0000,S,12000.0000,W,1,07,0.8,12.3,M", msg)
        self.assertEqual(legacy_line(msg)[1]["longitude"], -120)
        self.assertIsNone(gga(bytes(20)))

    def test_loss_and_duplicates(self):
        r = self.setup_run("serial")
        sim = Simulator()
        for i, scene in enumerate(["normal", "silent", "nofix", "duplicate"]):
            r.ingest(sim.tick(scene), 1800000000 + i)
        meta, events = self.read(r)
        self.assertEqual([t for t, _ in events], [0, 2000, 3000])
        self.assertNotIn(b"$GPGGA", events[1][1])
        self.assertNotIn("ADC", meta["counts"])
        self.assertEqual(meta["skipped"]["duplicate_or_late"], 1)

    def test_virtual_serial(self):
        import serial

        r = self.setup_run()
        r.ingest(Simulator().tick(), 1800000000)
        meta, events = self.read(r)
        expected = (self.root / meta["rx"]).read_bytes()
        with serial.serial_for_url("loop://", timeout=2) as port:
            replay(events, port)
            self.assertEqual(port.read(len(expected)), expected)
