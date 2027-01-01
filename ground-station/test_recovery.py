"""Matched radio traces, including a forced outage over the ascent/descent turn."""

import csv
import io
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean

import recovery as rec
import test_radio
from receiver import Frame
from telemetry import packet
from test_sensor_stream import frames


def prepare(dest):
    dest.mkdir(parents=True, exist_ok=True)
    base = Path(__file__).resolve().parent
    subprocess.run(
        [
            "c++",
            "-std=c++11",
            "-O2",
            "-I",
            str(base.parent / "ground-station-wasm/dist/arduino/SateLink/src"),
            str(base / "recovery_replay.cpp"),
            "-o",
            str(dest / "experiment.exe"),
        ],
        check=True,
    )
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        test_radio.build(root)
        test_radio.inputs(root, 1316)
        subprocess.check_call(
            [str(root / "radio.exe"), "1536", "1", "1316000"], cwd=root
        )
        src = [
            f
            for f in frames((root / "offered.bin").read_bytes())
            if 1080000 <= f.uptime_ms < 1316000
        ]
        src.sort(key=lambda f: f.uptime_ms)
        data = b"".join(
            packet(f.kind, f.payload, i, f.uptime_ms, f.flags)
            for i, f in enumerate(src)
        )
        (dest / "source.bin").write_bytes(data)
        return frames(data)


def samples(records):
    return Counter(
        (fid, k, s, t, q, v) for fid, _, k, s, t, q, _, _, v in rec.timeline(records)
    )


def events(data):
    return sum(
        n
        for (_, k, _, t, _, _), n in data.items()
        if k in (4, 5) and 1105410 <= t < 1125410
    )


def simulate(dest, src, tests):
    truth = samples(rec.rebuild(src)[0])
    allowed = set(map(test_radio.identity, src))
    total = events(truth)
    assert total == 1500
    result = []
    for rate, loss, gap, mode, seed in tests:
        out = subprocess.check_output(
            [
                str(dest.resolve() / "experiment.exe"),
                *map(str, (rate, loss, gap, mode, seed)),
            ],
            cwd=dest,
        )
        rx = frames((dest / "received.bin").read_bytes())
        records, stats = rec.rebuild(rx)
        assert not stats["bad_parity"] and not stats["malformed"]
        assert all(test_radio.identity(f) in allowed for _, f, _, _ in records)
        got = samples(records)
        assert not got - truth
        pos = sum(n for (_, k, *_), n in got.items() if k == 1)
        # The outer live GPS timestamp is the batch end, not reception time.
        live = sum(f.payload[2] for f in rx if f.kind == 228 and f.payload[0] == 1)
        row = [
            rate,
            loss,
            gap,
            mode,
            seed,
            *map(int, out.split()[:7]),
            stats["fec"],
            stats["copies"],
            events(got),
            total,
            live,
            pos,
            len([k for k in truth if k[1] == 1]),
            sum(got.values()),
            sum(truth.values()),
            int(out.split()[7]),
        ]
        result.append(row)
        if (rate, loss, gap, mode, seed) == (768, 10, 20, 7, 1):
            for name in ("received.bin", "trace.csv"):
                shutil.copy(dest / name, dest / ("case-" + name))
            with (dest / "case-timeline.csv").open("w", newline="") as file:
                w = csv.writer(file)
                w.writerow(
                    [
                        "flight",
                        "relative_ms",
                        "kind",
                        "source",
                        "ms",
                        "flags",
                        "via",
                        "wire_seq",
                        "values",
                    ]
                )
                w.writerows(rec.timeline(records))
    return result


def run(dest):
    src = prepare(dest)
    tests = [
        (r, l, g, m, s)
        for r in (384, 768, 1536, 0)
        for l in (0, 10, 30)
        for g in (0, 20, 60)
        for m in (0, 7)
        for s in range(1, 2 if not l else 4)
    ]
    tests.extend((768, 10, 20, m, s) for m in (1, 2, 4, 8) for s in (1, 2, 3))
    result = simulate(dest, src, tests)
    with (dest / "metrics.csv").open("w", newline="") as file:
        w = csv.writer(file)
        w.writerow(
            [
                "Bps",
                "loss",
                "outage",
                "mode",
                "seed",
                "tx_bytes",
                "rx_bytes",
                "blocked",
                "lost",
                "parity_bytes",
                "copy_bytes",
                "replay_bytes",
                "fec_frames",
                "duplicate_frames",
                "event",
                "total_event",
                "live_gps",
                "gps",
                "total_gps",
                "samples",
                "total_samples",
                "gps_p95_ms",
            ]
        )
        w.writerows(result)
    groups = defaultdict(list)
    for row in result:
        groups[tuple(row[:4])].append(row)
    with (dest / "summary.csv").open("w", newline="") as file:
        w = csv.writer(file)
        w.writerow(
            [
                "Bps",
                "loss",
                "outage",
                "mode",
                "event_pct",
                "live_gps_pct",
                "gps_pct",
                "all_pct",
                "mean_fec",
                "tx_B",
                "p95gps_ms",
            ]
        )
        for key, group in groups.items():
            v = [mean(vals) for vals in zip(*group)]
            metrics = [
                100 * v[14] / v[15],
                100 * v[16] / v[18],
                100 * v[17] / v[18],
                100 * v[19] / v[20],
                v[12],
                v[5],
                v[21],
            ]
            w.writerow([*key, *(round(x, 2) for x in metrics)])
    for name in ("experiment.exe", "trace.csv", "received.bin"):
        (dest / name).unlink()


class Repair(unittest.TestCase):
    def test_parity(self):
        src = [
            Frame(126, 1, 1, (i - 2) & rec.MASK, i, b"x" * (i + 1)) for i in range(6)
        ]
        data = bytearray(27)
        for f in src:
            for j, v in enumerate(rec.wire(f)):
                data[j] ^= v
        p = Frame(230, 1, 1, 4, 9, b"\x06" + data)
        for missing in src:
            fs = [p] + [f for f in src if f != missing]
            records, stats = rec.rebuild(fs[::-1])
            self.assertEqual([r[1] for r in records], src)
            self.assertEqual(stats["fec"], 1)
        self.assertFalse(rec.rebuild([p] + src[2:])[1]["fec"])
        data[-1] ^= 1
        bad = Frame(230, 1, 1, 4, 9, b"\x06" + data)
        self.assertEqual(rec.rebuild([bad] + src[1:])[1]["bad_parity"], 1)

    def test_merged_file(self):
        p = bytes.fromhex("03 11 01 10 00 00 20 cd 8b 01 00")
        a = Frame(228, 1, 1, 3, 0xFFFFFFFE, p)
        b = Frame(228, 1, 1, 8, 1, p)
        delayed = Frame(229, 1, 1, 10, 10, b"\x02" + rec.wire(a))
        replica = Frame(229, 1, 1, 11, 15, b"\x01" + rec.wire(b))
        with sqlite3.connect(":memory:") as db:
            db.execute("create table frames(kind,flags,flight,seq,ms,payload)")
            for f in [b, delayed, replica, replica]:
                db.execute(
                    "insert into frames values(?,?,?,?,?,?)",
                    (f.kind, f.flags, f.flight_id, f.sequence, f.uptime_ms, f.payload),
                )
            out = io.StringIO()
            stats = rec.export(db, out)
            self.assertEqual((stats["copies"], stats["duplicate"]), (1, 1))
            rows = list(csv.DictReader(io.StringIO(out.getvalue())))
            self.assertEqual(
                [(x["via"], x["relative_ms"]) for x in rows],
                [("replay", "0"), ("live", "3")],
            )
            self.assertEqual(
                [(f.sequence, f.uptime_ms) for f in frames(rec.reconstructed(db))],
                [(0, 0xFFFFFFFE), (1, 1)],
            )
        bad = Frame(229, 1, 1, 12, 17, b"\x01" + rec.wire(b)[:-1])
        self.assertEqual(rec.rebuild([bad])[1]["malformed"], 1)

    def test_feedback(self):
        feedback = rec.Feedback()
        feedback.report(0)
        feedback.observe(Frame(126, 1, 3, 1, 1, b"x"))
        (f,) = frames(feedback.report(2))
        self.assertEqual((f.flight_id, f.kind, f.payload), (3, 231, b"\x0b\x00"))

    @unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
    def test_event(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp)
            src = prepare(dest)
            a, b = simulate(dest, src, [(768, 10, 20, m, 1) for m in (0, 7)])
            self.assertGreater(b[14], a[14])
            self.assertGreater(b[12], 0)


if __name__ == "__main__":
    run(Path(sys.argv[1]))
