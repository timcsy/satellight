"""Use the actual station feedback and flight controller over a simulated duplex pipe."""

import csv
import random
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from collections import defaultdict
from pathlib import Path
from statistics import mean

import recovery as rec
import test_radio
import test_recovery as replay
from receiver import Frame
from test_sensor_stream import frames


def exchange(dest, rate, loss, gap, mode, seed, reverse):
    feedback = rec.Feedback()
    selective = rec.SelectiveFeedback()
    rng = random.Random(seed + 2000)
    up = upLost = 0
    permitted = {}
    trace = []
    with subprocess.Popen(
        [
            str(dest.resolve() / "experiment.exe"),
            *map(str, (rate, loss, gap, mode, seed)),
            "pipe",
        ],
        cwd=dest,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    ) as proc:
        try:
            for t in range(1080000, 1320000, 500):
                (n,) = struct.unpack("<I", proc.stdout.read(4))
                for f in frames(proc.stdout.read(n)):
                    if f.kind == rec.HISTORICAL:
                        key = rec.batch_key(f)
                        assert any(key in slots for slots in permitted.values()), (
                            "unsolicited replay"
                        )
                        for slots in permitted.values():
                            slots.discard(key)
                    feedback.observe(f)
                    if mode & 16:
                        selective.observe(f)
                reports = [feedback.report(t / 1000)]
                descriptors = {
                    page: info[0] for (_, page), info in selective.pages.items()
                }
                if mode & 16:
                    reports += selective.reports(t / 1000)
                msg = bytearray()
                for b in reports:
                    if not b:
                        continue
                    up += len(b)
                    lost = (
                        rng.randrange(100) < reverse
                        or 1105400 <= t < 1105400 + gap * 1000
                    )
                    if b[3] == rec.SELECT:
                        page, mask = struct.unpack_from("<II", b, 19)
                        slots = descriptors[page]
                        trace.append(
                            (
                                t,
                                page,
                                len(slots),
                                hex(mask),
                                mask.bit_count(),
                                int(lost),
                            )
                        )
                        if not lost:
                            permitted[page] = {
                                key for i, key in enumerate(slots) if mask & (1 << i)
                            }
                    if lost:
                        upLost += len(b)
                    else:
                        msg.extend(b)
                proc.stdin.write(struct.pack("<I", len(msg)) + msg)
                proc.stdin.flush()
            line = proc.stdout.readline()
            assert not proc.wait(timeout=10)
        except BaseException:
            proc.kill()
            raise
    if (rate, loss, gap, mode, seed, reverse) == (768, 10, 20, 23, 1, 0):
        with (dest / "feedback.csv").open("w", newline="") as file:
            writer = csv.writer(file)
            writer.writerow(["ms", "page", "size", "mask", "missing", "lost"])
            writer.writerows(trace)
    return [*map(int, line.split()), up, upLost]


def measure(dest, src, cases):
    allowed = {test_radio.identity(f) for f in src}
    truth = replay.samples(rec.rebuild(src)[0])
    total = replay.events(truth)
    rows = []
    for rate, loss, gap, seed, reverse in cases:
        for mode in (7, 23):
            (
                manifest,
                pages,
                ack,
                asked,
                retry,
                gaveup,
                tx,
                rx,
                blocked,
                lost,
                parity,
                copies,
                back,
                delay,
                up,
                uplost,
            ) = exchange(dest, rate, loss, gap, mode, seed, reverse)
            wire = (dest / "received.bin").read_bytes()
            received = frames(wire)
            assert rx == len(wire)
            records, stats = rec.rebuild(received)
            assert not stats["bad_parity"] and not stats["malformed"]
            assert all(test_radio.identity(f) in allowed for _, f, _, _ in records)
            got = replay.samples(records)
            assert not got - truth
            live = sum(f.payload[2] for f in received if f.kind == 228)
            gps = sum(
                f.payload[2] for f in received if f.kind == 228 and f.payload[0] == 1
            )
            useful = sum(21 + len(f.payload) for _, f, _, _ in records)
            row = {
                "rate": rate,
                "loss": loss,
                "gap": gap,
                "seed": seed,
                "reverse": reverse,
                "mode": mode,
                "event_pct": 100 * replay.events(got) / total,
                "live_pct": 100 * live / sum(truth.values()),
                "gps_live_pct": 100
                * gps
                / sum(n for (_, k, *_), n in truth.items() if k == 1),
                "all_pct": 100 * sum(got.values()) / sum(truth.values()),
                "eff_pct": 100 * useful / (tx + up),
                "total_B": tx + up,
                "tx_B": tx,
                "up_B": up,
                "replay_B": back,
                "inventory_B": manifest,
                "repair_B": back + manifest + up,
                "parity_B": parity,
                "copy_B": copies,
                "rx_B": rx,
                "return_lost_B": uplost,
                "blocked": blocked,
                "lost": lost,
                "duplicate": stats["copies"],
                "pages": pages,
                "ack": ack,
                "asked": asked,
                "retry": retry,
                "abandoned": gaveup,
                "gps_p95_ms": delay,
            }
            rows.append(row)
            if (rate, loss, gap, reverse, seed) == (768, 10, 20, 0, 1):
                (dest / f"case-{mode}.bin").write_bytes(wire)
                shutil.copy(dest / "trace.csv", dest / f"trace-{mode}.csv")
                print(row, flush=True)
    return rows


def run(dest):
    src = replay.prepare(dest)
    cases = [
        (r, l, g, s, 0)
        for r in (384, 768, 1536, 0)
        for l in (0, 10, 30)
        for g in (0, 20, 60)
        for s in range(1, 2 if not l else 4)
    ]
    cases.extend((768, 10, 20, s, r) for r in (10, 30, 100) for s in (1, 2, 3))
    rows = measure(dest, src, cases)
    groups = defaultdict(list)
    for r in rows:
        groups[tuple(r[k] for k in ("rate", "loss", "gap", "reverse", "mode"))].append(
            r
        )
    for name, data in [
        ("metrics", rows),
        (
            "summary",
            [
                {k: round(mean(r[k] for r in group), 2) for k in rows[0] if k != "seed"}
                for group in groups.values()
            ],
        ),
    ]:
        with (dest / (name + ".csv")).open("w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=data[0].keys())
            w.writeheader()
            w.writerows(data)
    for name in ("received.bin", "trace.csv", "experiment.exe"):
        (dest / name).unlink()


class Selective(unittest.TestCase):
    def test_mask_and_repair(self):
        fb = rec.SelectiveFeedback()
        raw = bytes.fromhex("03 11 01 10 00 00 20 cd 8b 01 00")
        src = [
            Frame(228, 1, 1, i, (0xFFFFFF00 + i * 200) & rec.MASK, raw)
            for i in range(6)
        ]
        descriptors = bytearray(struct.pack("<BII", 6, 7, src[0].uptime_ms))
        parity = bytearray(len(rec.wire(src[0])))
        for i, f in enumerate(src):
            descriptors.extend(struct.pack("<HBBH", i * 200, *rec.batch_key(f)[1:]))
            for j, x in enumerate(rec.wire(f)):
                parity[j] ^= x
        page = Frame(rec.INVENTORY, 1, 1, 7, 600, bytes(descriptors))
        fb.observe(page)
        for i in (0, 2, 3, 5):
            fb.observe(src[i])
        fb.observe(Frame(228, 1, 2, 1, src[1].uptime_ms, raw))

        def mask(t):
            (reply,) = frames(fb.reports(t)[0])
            self.assertEqual((reply.flight_id, reply.kind), (1, rec.SELECT))
            return struct.unpack("<II", reply.payload)

        self.assertEqual(mask(0), (7, 0b010010))
        self.assertEqual(fb.reports(0.1), [])
        fb.observe(Frame(230, 1, 1, 6, 1000, b"\x06" + parity))
        fb.observe(src[4])
        self.assertEqual(mask(0.2), (7, 0))
        self.assertEqual(fb.status()["fec"], 1)
        fb.observe(Frame(rec.INVENTORY, 1, 1, 8, 1100, page.payload))
        self.assertEqual(mask(0.3), (7, 0))
        fb.observe(Frame(rec.INVENTORY, 1, 1, 9, 1200, page.payload[:-1]))
        self.assertEqual(fb.stats["malformed"], 1)
        self.assertEqual(fb.reports(0.4), [])
        delayed = Frame(rec.HISTORICAL, 1, 1, 10, src[4].uptime_ms, raw)
        merged, stats = rec.rebuild([delayed, page, src[4]])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0][2], "live")
        self.assertEqual(stats["copies"], 1)

    @unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
    def test_duplex(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            old, new = measure(d, replay.prepare(d), [(768, 10, 20, 1, 0)])
            self.assertGreater(new["ack"], 0)
            self.assertLess(new["replay_B"], old["replay_B"])


if __name__ == "__main__":
    run(Path(sys.argv[1]))
