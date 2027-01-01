import json
import tempfile
import unittest
from pathlib import Path

from workshop import attempt, csv_fix, questions, rotation, temperatures, voltage


class WorkshopTests(unittest.TestCase):
    def test_boundaries(self):
        self.assertEqual(csv_fix(3001, 1, 1, 1), "08:00:00,,,,0")
        self.assertEqual(csv_fix(3000, 1, 3001, 1), "08:00:00,23.000000,120.200000,,1")
        self.assertEqual(temperatures(-127, 5), "NA,5.00,NA")
        self.assertEqual(voltage(4095, 5, 4700, 6800, 8), "NA,FULL")
        self.assertEqual(voltage(3850, 5, 4700, 6800, 7.96), "7.948,OK,0.15%")
        self.assertEqual(
            rotation([(0, 0, 26)] * 2 + [None] + [(0, 0, 26)] * 3).split(",")[2:],
            ["NA", "STILL_OR_SLOW", "STILL_OR_SLOW", "ROTATING"],
        )

    def test_repeat(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "record.jsonl"
            for unit, prompt, expected in questions():
                self.assertFalse(
                    attempt(path, unit, prompt, "", expected, "v1", "first")
                )
                self.assertTrue(
                    attempt(path, unit, prompt, expected, expected, "v2", "retest")
                )
            rows = [json.loads(s) for s in path.read_text(encoding="utf8").splitlines()]
            self.assertEqual([r["result"] for r in rows], ["FAIL", "PASS"] * 23)
