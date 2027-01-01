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


def exchange(dest, rate, loss, gap, mode, seed, reverse, start=None):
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
            "pipe" if start is None else str(start),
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
                        rng.randrange(100) < min(100, reverse)
                        and (reverse != 101 or 1140000 <= t < 1200000)
                        and (reverse != 102 or b[3] == rec.SELECT)
                        and (
                            reverse != 103
                            or (b[3] == rec.SELECT and 1140000 <= t < 1200000)
                        )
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


def measure(dest, src, cases, modes=(7, 23)):
    allowed = {test_radio.identity(f) for f in src}
    truth = replay.samples(rec.rebuild(src)[0])
    total = replay.events(truth)

    def critical(samples):
        return sum(
            n
            for (_, k, _, t, *_), n in samples.items()
            if k in (4, 5) and 1108910 <= t < 1111910
        )

    core = critical(truth)
    rows = []
    for rate, loss, gap, seed, reverse, *offset in cases:
        for mode in modes:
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
            ) = exchange(dest, rate, loss, gap, mode, seed, reverse, *offset)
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
            if any(m & 32 for m in modes):
                from telemetry import Decoder

                display = Decoder(True)
                for frame in received:
                    if rec.is_gps(frame) or frame.kind == rec.COPY:
                        display.consume(frame, frame.sequence)
                assert not display.stats["malformed"]
                gps_total = sum(n for (_, k, *_), n in truth.items() if k == 1)
                row["gps_display_pct"] = (
                    100 * (gps + display.fast_gps_samples) / gps_total
                )
                row["fast_samples"] = display.fast_gps_samples
                diag = {}
                if mode & 32:
                    with (dest / "link.csv").open() as file:
                        diag = list(csv.DictReader(file))[-1]
                for key in (
                    "transitions",
                    "recoveries",
                    "blind_frames",
                    "gps_replaced",
                ):
                    row[key] = int(diag.get(key, 0))
                row["gps_final_pct"] = (
                    100
                    * sum(n for (_, k, *_), n in got.items() if k == 1)
                    / sum(n for (_, k, *_), n in truth.items() if k == 1)
                )
                if (
                    rate == 768
                    and loss == 10
                    and gap == 20
                    and seed == 1
                    and reverse in (0, 100, 101)
                ):
                    (dest / f"rx-{reverse}-{mode}.bin").write_bytes(wire)
                    if mode == max(modes):
                        shutil.copy(dest / "link.csv", dest / f"link-{reverse}.csv")
            if any(m & 64 for m in modes):
                cost = dest / "cost.csv"
                repeated, packets, reads = map(int, cost.read_text().split(","))
                cost.unlink()
                row.update(repeated_B=repeated, packets=packets)
                assert 0 <= repeated <= tx and packets > 0
            if any(m & 128 for m in modes):
                row.update(
                    sd_reads=reads,
                    systematic=stats["systematic"],
                    fountain=stats["fountain"],
                )
            if 1783 in modes:
                row["critical_pct"] = 100 * critical(got) / core
            if offset:
                row["start_s"] = offset[0]
            rows.append(row)
            if (rate, loss, gap, reverse, seed) == (768, 10, 20, 0, 1):
                (dest / f"case-{mode}.bin").write_bytes(wire)
                shutil.copy(dest / "trace.csv", dest / f"trace-{mode}.csv")
                print(row, flush=True)
    return rows


def run(
    dest,
    hybrid=False,
    adaptive=False,
    validation=False,
    fountain=False,
    sliding=False,
    random_gaps=False,
    holdout=False,
    layered=False,
    long_test=False,
    tail_test=False,
    progressive=False,
):
    layered = layered or long_test or tail_test or progressive
    random_gaps = random_gaps or holdout or long_test
    sliding = sliding or random_gaps or layered
    fountain = fountain or sliding
    adaptive = adaptive or validation or fountain
    hybrid = hybrid or adaptive
    src = replay.prepare(dest)
    cases = [
        (r, l, g, s, 0)
        for r in (384, 768, 1536, 0)
        for l in (0, 10, 30)
        for g in (0, 20, 60)
        for s in range(1, 2 if not l else 4)
    ]
    cases.extend((768, 10, 20, s, r) for r in (10, 30, 100) for s in (1, 2, 3))
    if hybrid:
        cases.extend(
            (r, l, g, s, 100)
            for r in (384, 768, 1536, 0)
            for l in (0, 10, 30)
            for g in (0, 20, 60)
            for s in range(1, 2 if not l else 4)
            if (r, l, g) != (768, 10, 20)
        )
        cases.extend((768, 10, 20, s, v) for v in (101, 102, 103) for s in (1, 2, 3))
    if validation:
        cases = [
            (768, loss, gap, seed, 100)
            for loss, gap in ((10, 20), (30, 60), (15, 40), (20, 90))
            for seed in range(4, 14)
        ]
    modes = (55, 119) if adaptive else (23, 55) if hybrid else (7, 23)
    if fountain:
        modes = (119, 247, 503) if validation else (119, 247)
    if sliding:
        modes = (247, 759)
    if random_gaps:
        rng = random.Random(130014 if holdout else 130013)
        cases = [
            (
                rng.choice((384, 768, 1536, 0)),
                loss,
                rng.randint(low, high),
                seed,
                100,
                rng.randint(0, 130),
            )
            for loss in (0, 10, 20, 30)
            for low, high in ((1, 30), (31, 60), (61, 90), (91, 110))
            for seed in (range(30, 40) if holdout else range(20, 30))
        ]
    if layered:
        modes = (247, 759, 3831, 1783) if random_gaps else (247, 759, 1783)
    if long_test:
        rng = random.Random(140042)
        cases = [
            (
                rng.choice((384, 768, 1536, 0)),
                loss,
                rng.randint(lo, hi),
                seed,
                100,
                rng.randint(0, 240 - hi),
            )
            for loss in (0, 10, 20, 30)
            for lo, hi in ((61, 90), (91, 110), (111, 130))
            for seed in range(41, 53)
        ]
    if tail_test:
        # No post-blackout drain. The radio stays silent until the recording ends.
        modes = (247, 759, 3831, 1783)
        cases = [
            (768, loss, 240 - start, seed, 100, start)
            for start in (130, 160, 190)
            for loss in (10, 30)
            for seed in range(60, 64)
        ]
    if progressive:
        modes=(1783,5879)
    rows = measure(dest, src, cases, modes)
    groups = defaultdict(list)
    for r in rows:
        groups[
            tuple(r[k] for k in ("rate", "loss", "gap", "reverse", "mode"))
            + (r.get("start_s"),)
        ].append(r)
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
    if hybrid:
        (dest / "link.csv").unlink()
        (dest / "cost.csv").unlink(missing_ok=True)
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
    run(
        Path(sys.argv[1]),
        "--hybrid" in sys.argv,
        "--adaptive" in sys.argv,
        "--validation" in sys.argv,
        "--fountain" in sys.argv,
        "--sliding" in sys.argv,
        "--random-gaps" in sys.argv,
        "--holdout" in sys.argv,
        "--layered" in sys.argv,
        "--long-test" in sys.argv,
        "--tail-test" in sys.argv,
        "--progressive" in sys.argv,
    )
