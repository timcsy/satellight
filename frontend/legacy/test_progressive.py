"""Paired permanent cuts. Only the simulated radio knows the cutoff."""

import csv
import random
import sys
import unittest
from pathlib import Path
from test_arq import measure, replay, rec, frames


def run(dest):
    src = replay.prepare(dest)
    truth = replay.samples(rec.rebuild(src)[0])
    rng = random.Random(1500)
    cuts = [30, 32, 35, 40, 46, 50, 55, 60, 65, 75, 90, 110, 130, 160, 190, 220, 240]
    cases = [
        (768, loss, seed, cut)
        for loss in (0, 10, 30)
        for seed in range(1, 2 if not loss else 5)
        for cut in cuts
    ]
    cases += [
        (
            rng.choice([384, 768, 1536]),
            rng.choice([0, 10, 20, 30]),
            seed,
            rng.randint(31, 239),
        )
        for seed in range(100, 200)
    ]
    previous = {}
    with (dest / "cuts.csv").open("w") as file:
        writer = None
        for rate, loss, seed, cut in cases:
            for mode in (1783, 5879):
                (row,) = measure(
                    dest, src, [(rate, loss, 240 - cut, seed, 100, cut)], (mode,)
                )
                wire = (dest / "received.bin").read_bytes()
                rx = frames(wire)
                got = replay.samples(rec.rebuild(rx)[0])
                end = 1080000 + cut * 1000
                assert all(f.uptime_ms < end for f in rx)
                assert all(t < end for _, _, _, t, *_ in got)
                key = mode, loss, seed
                assert not previous.get(key, got) - got
                if seed < 100:
                    previous[key] = got
                bins = [
                    {
                        (t - 1105410) // 1000
                        for _, k, _, t, q, _ in got
                        if k == channel and q & 7 == 1 and 1105410 <= t < 1125410
                    }
                    for channel in (4, 5)
                ]
                both = bins[0] & bins[1]
                marker = any(f.kind == 239 for f in rx)
                gps = sum(
                    n for (_, k, _, t, *_), n in truth.items() if k == 1 and t < end
                )
                row.update(
                    bins=len(both),
                    outline=int(len(both) >= 16 and {4, 5, 6} <= both),
                    marker=int(marker),
                    full=int(replay.events(got) == replay.events(truth)),
                    core=100
                    * sum(
                        n
                        for (_, k, _, t, *_), n in got.items()
                        if k in (4, 5) and 1108910 <= t < 1111910
                    )
                    / 225,
                    gps_before=100
                    * (
                        row["fast_samples"]
                        + sum(
                            f.payload[2]
                            for f in rx
                            if f.kind == 228 and f.payload[0] == 1
                        )
                    )
                    / gps,
                )
                if not loss and seed == 1 and mode == 5879:
                    (dest / f"cut-{cut}.bin").write_bytes(wire)
                    if cut == 240:
                        assert row["full"] and marker
                if writer is None:
                    writer = csv.DictWriter(file, fieldnames=row)
                    writer.writeheader()
                writer.writerow(row)
                file.flush()


class OutlineTest(unittest.TestCase):
    def test_wrap_missing_and_duplicate(self):
        import io
        import sqlite3
        import struct

        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("create table frames(kind, flags, flight, seq, ms, payload)")
        trigger = 0xFFFFFF00
        alert = struct.pack("<BI", 1, trigger)
        for i, payload in enumerate((alert, alert, alert[:4], b"\0" + alert[1:])):
            db.execute("insert into frames values(239,1,1,?,?,?)", (i, 5, payload))
        for i, (fid, flags, t) in enumerate([(1, 1, 5), (1, 2, 1500), (2, 1, 2600)]):
            payload = bytes([4, 2, 1]) + b"".join(
                struct.pack("<Bh", 16, x) for x in (0, -3, 7, 12)
            )
            db.execute(
                "insert into frames values(228,?,?,?,?,?)",
                (flags, fid, 10 + i, t, payload),
            )
        buf = io.StringIO()
        rec.outline(db, buf)
        rows = list(csv.DictReader(io.StringIO(buf.getvalue())))
        self.assertEqual(len(rows), 40)
        self.assertEqual(sum(int(x["valid_samples"]) for x in rows), 1)
        self.assertEqual(rows[5]["min_x"], "-3")
        self.assertEqual(rows[6]["max_x"], "")
        self.assertEqual(rows[-1]["source"], "")

    def test_delayed_repairs(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            src = replay.prepare(d)
            measure(d, src, [(768, 0, 0, 1, 100)], (5879,))
            packets = frames((d / "received.bin").read_bytes())
            block = [
                p
                for p in packets
                if p.kind == rec.LAYERED
                and (
                    p.payload[3] < 8
                    and not p.payload[5]
                    or p.payload[3] == 0
                    and p.payload[4] in (80, 84)
                )
            ]
            self.assertEqual(len(block), 10)
            keep = [p for p in block if p.payload[5] or p.payload[3] >= 4]
            restored, stats = rec.rebuild(reversed(keep))
            self.assertEqual(stats["fountain"], 4)
            self.assertEqual(
                replay.samples(restored), replay.samples(rec.rebuild(block)[0])
            )


if __name__ == "__main__":
    run(Path(sys.argv[1]))
