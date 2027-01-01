import unittest

from archive import legacy_line
from lab import CHAT, HELLO, nmea, simulate


def run(**kw):
    config = {
        "task": "temp",
        "tx": "text",
        "rx": "text",
        "direction": "down",
        "channel": "1",
        "listen": "1",
        "scene": "normal",
        "message": "PING",
        "ping": True,
        "raw": "2631",
        "sensor": "18",
        "expect": "18",
        "tag": "$Temp",
        "sep": ",",
        "delimiter": ",",
        "integer": False,
        "invalid": True,
        "header": "SECEP",
        "column": "2",
        "kind": "35",
        "gain": "1",
        "bias": "0",
        "swap": False,
        "forward": True,
        "echo": True,
        "target": "GGA",
    }
    return simulate({**config, **kw})


def raw(rows):
    return b"".join(bytes.fromhex(r["hex"]) for r in rows)


class TestLab(unittest.TestCase):
    def test_round_trips(self):
        for mode in ("text", "bin"):
            for msg, expected in (
                ("PING", ["PING", "PONG"]),
                ("ping", ["ping"]),
                ("PINGX", ["PINGX"]),
            ):
                result = run(
                    task="chat",
                    direction="up",
                    tx=mode,
                    rx=mode,
                    kind=CHAT,
                    message=msg,
                    header="*",
                )
                self.assertEqual([r["status"] for r in result["rx"]], expected)
            self.assertFalse(run(task="chat", listen="9", tx=mode, rx=mode)["rx"])
        self.assertEqual(
            len(run(task="chat", direction="up", tx="text", rx="bin")["rx"]), 1
        )

    def test_sequence_faults(self):
        for mode in ("text", "bin"):
            for task, kind in [("hello", HELLO), ("temp", 35)]:
                for scene, received, unique in [
                    ("loss", 7, 7),
                    ("duplicate", 13, 10),
                    ("delay", 10, 10),
                    ("damage", 10, 8),
                    ("normal", 10, 10),
                ]:
                    d = run(tx=mode, rx=mode, task=task, kind=kind, scene=scene)
                    self.assertEqual((len(d["rx"]), d["unique"]), (received, unique))
                    if scene == "delay":
                        self.assertEqual([r["seq"] for r in d["rx"]][2:4], [4, 3])
                    if scene == "damage":
                        self.assertNotEqual(raw(d["tx"]), raw(d["rx"]))
                        if mode == "bin":
                            self.assertIn("CRC", d["rx"][0]["status"])
                    if scene == "normal" and task == "temp":
                        self.assertEqual(d["rx"][3]["status"], "NA")
                        self.assertNotIn("value", d["rx"][3])
                        self.assertEqual(d["rx"][3]["seq"], 4)

    def test_independent_settings(self):
        for cfg in (
            {"header": "$Wrong"},
            {"delimiter": "|"},
            {"column": 3},
            {"rx": "bin"},
            {"tx": "bin"},
            {"tx": "bin", "rx": "bin", "expect": 20},
        ):
            d = run(task="monitor", **cfg)
            self.assertEqual(raw(d["tx"]), raw(d["rx"]))
            self.assertNotIn("value", d["rx"][0])
        d = run(
            task="monitor", header="$Temp", integer=True, raw=250, gain=0.01, bias=-1
        )
        self.assertEqual(d["rx"][0]["value"], 1.5)
        self.assertEqual(
            run(task="monitor", header="$Temp", raw=-100)["rx"][0]["value"], -1
        )

    def test_two_encodings(self):
        for task, header, kind, col in [
            ("monitor", "$Temp", 35, 2),
            ("adc", "$ADC", 64, 3),
            ("gps", "$GPGGA", 32, 2),
        ]:
            c = {
                "task": task,
                "header": header,
                "kind": kind,
                "column": col,
                "invalid": False,
            }
            t = run(**c)
            b = run(**c, tx="bin", rx="bin")
            self.assertEqual(t["sizes"], [len(raw(t["rx"])), len(raw(b["rx"]))])
            for a, z in zip(t["rx"], b["rx"], strict=True):
                self.assertEqual(legacy_line(bytes.fromhex(a["hex"]))[0], kind)
                for k in ("value", "point", "alt", "status"):
                    self.assertEqual(a.get(k), z.get(k))
        self.assertEqual(
            run(task="adc", header="$ADC", column=3, swap=True)["rx"][0]["value"], 6.1
        )

    def test_gnss(self):
        for target in ["GGA", "RMC"]:
            d = run(task="gps", target=target, header="$GP" + target)
            self.assertEqual(len(d["tx"]), 10)
            for i, r in enumerate(d["rx"]):
                s = bytes.fromhex(r["hex"]).decode().strip()
                self.assertEqual(s, d["trace"][i * 6 + 2 + (target == "RMC")][1])
                self.assertTrue(nmea(s))
                self.assertIn("point", r)
            self.assertEqual(len(d["trace"]), 70)
        for mode in ["text", "bin"]:
            d = run(
                task="gps", tx=mode, rx=mode, header="$GPGGA", kind=32, scene="nofix"
            )
            self.assertTrue(
                all(r["status"] == "無定位" and "point" not in r for r in d["rx"])
            )
        self.assertEqual(run(task="gps", forward=False)["rx"], [])
        self.assertEqual(len(run(task="gps", echo=False)["trace"]), 60)
        with self.assertRaises(ValueError):
            run(task="gps", target="RMC", tx="bin")

    def test_starter(self):
        for enc in ("bin", "text"):
            gps = {
                "practice": True,
                "task": "gps",
                "port1": "Serial",
                "tx": enc,
                "rx": enc,
                "kind": 32,
                "header": "$GPGGA",
            }
            self.assertEqual(run(**gps, port2="")["rx"], [])
            self.assertEqual(len(run(**gps, port2="RF_UART")["rx"]), 10)
            with self.assertRaises(ValueError):
                run(**gps, port2="Serial")
            chat = {
                "task": "chat",
                "practice": True,
                "direction": "up",
                "command": "REQ",
                "reply": "ACK",
                "tx": enc,
                "rx": enc,
                "kind": 224,
                "header": "*",
            }
            self.assertEqual(len(run(**chat, message="REQX")["rx"]), 1)
            self.assertEqual(run(**chat, message="REQ")["rx"][-1]["status"], "ACK")

    def test_rebuild(self):
        for task, kind in [("monitor", 35), ("adc", 64), ("gps", 32)]:
            a = run(task=task, invalid=False)
            b = run(task=task, tx="bin", rx="bin", kind=kind, invalid=False)
            self.assertEqual(
                [r["text"] for r in b["rx"]], raw(a["tx"]).decode().splitlines()
            )

    def test_channel_matrix(self):
        # All paired classroom modes, including neutral effects such as nofix on ADC.
        for task, header, kind in [
            ("chat", "*", CHAT),
            ("hello", "SECEP", HELLO),
            ("temp", "SECEP", 35),
            ("monitor", "$Temp", 35),
            ("adc", "$ADC", 64),
            ("gps", "$GPGGA", 32),
        ]:
            for enc in ("text", "bin"):
                for scene in (
                    "normal",
                    "loss",
                    "duplicate",
                    "delay",
                    "damage",
                    "nofix",
                ):
                    with self.subTest(task=task, enc=enc, scene=scene):
                        d = run(
                            task=task,
                            tx=enc,
                            rx=enc,
                            kind=kind,
                            header=header,
                            scene=scene,
                        )
                        count = 1 if task == "chat" else 10
                        self.assertEqual(len(d["tx"]), count)
                        expected = []
                        for i, t in enumerate(d["tx"], 1):
                            data = bytearray.fromhex(t["hex"])
                            if scene == "loss" and not i % 3:
                                continue
                            if scene == "damage" and i in (1, 4):
                                data[-3] ^= 128
                            expected.append(
                                (
                                    t["ms"]
                                    + (1600 if scene == "delay" and not i % 3 else 20),
                                    bytes(data),
                                )
                            )
                            if scene == "duplicate" and not i % 3:
                                expected.append((t["ms"] + 21, bytes(data)))
                        self.assertEqual(
                            raw(d["rx"]), b"".join(x[1] for x in sorted(expected))
                        )
                        for r in d["rx"]:
                            damaged = scene == "damage" and r["ms"] in (1020, 4020)
                            self.assertEqual(r["hit"], not damaged)
                            if task == "gps":
                                self.assertEqual(
                                    "point" in r, not damaged and scene != "nofix"
                                )
                            if damaged:
                                self.assertNotIn("value", r)
