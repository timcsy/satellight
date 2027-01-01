"""Measure the real AVR batch writer and check all decoded sample tuples."""

import csv
import io
import re
import statistics
import subprocess
import sys
import tempfile
import timeit
from pathlib import Path

base = Path(__file__).resolve().parent
sys.path.insert(0, str(base.parent / "ground-station"))
from receiver import Receiver
from temperature_batch import unpack

SCENES = ["constant", "linear", "quadratic", "noise", "jitter", "wide"]
MODES = ["DELTA", "PACKED_DELTA", "DELTA_OF_DELTA", "AUTO"]


def inputs(s):
    rnd = 123
    rows = []
    for i in range(16):
        rnd = (rnd * 25173 + 13849) & 65535
        rows.append(
            (
                100 * i + (i % 3 if s == 4 else 0),
                [
                    2600,
                    2600 + 5 * i,
                    2600 + i * i,
                    2600 + rnd % 7 - 3,
                    2600 + 5 * i,
                    rnd - 65536 if rnd >= 32768 else rnd,
                ][s],
            )
        )
    return rows


def bench(lib, output):
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(
            [
                "arduino-cli",
                "compile",
                "--fqbn",
                "arduino:avr:uno",
                "--library",
                str(lib),
                "--output-dir",
                tmp,
                str(base / "compression"),
            ],
            check=True,
        )
        p = subprocess.Popen(
            [
                "simavr",
                "-m",
                "atmega328p",
                "-f",
                "16000000",
                str(Path(tmp) / "compression.ino.elf"),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        try:
            out = p.communicate(timeout=3)[0]
        except subprocess.TimeoutExpired:
            p.terminate()
            out = p.communicate()[0]
    logs = re.sub(rb"\x1b\[[0-9;]*m|[\r\n]", b"", out)
    matches = re.findall(rb"BLOCK (\d+) (\d+) (\d+) ([0-9A-F]+) END", logs)
    assert len(matches) == 24 and b"FINISHED" in logs, logs
    records = []
    observations = []
    for i, (s, m, t, b) in enumerate(matches):
        s, m = int(s), int(m)
        assert (s, m) == divmod(i, 4)
        wire = bytes.fromhex(b.decode())
        reader = Receiver(io.BytesIO())
        (f,) = reader.feed(wire, eof=True)
        assert (
            not reader.counts and f.flags == 1 and f.flight_id == 1 and f.sequence == 1
        )

        def decode(f=f):
            return unpack(f.payload, f.uptime_ms, f.kind)

        original = inputs(s)
        assert decode() == (18, original)
        for idx, ((ms, x), (t2, y)) in enumerate(
            zip(original, decode()[1], strict=True)
        ):
            observations.append(
                [
                    SCENES[s],
                    MODES[m],
                    idx,
                    1,
                    f.flight_id,
                    18,
                    f.payload[0],
                    ms,
                    t2,
                    x,
                    y,
                    1,
                    f.flags,
                ]
            )

        us = statistics.median(timeit.repeat(decode, number=1000, repeat=5)) * 1000
        records.append(
            [
                SCENES[s],
                MODES[m],
                f"{f.kind:02X}/{f.payload[2]}",
                len(wire),
                int(t) / 2,
                round(us, 2),
                b.decode(),
            ]
        )
        print(*records[-1][:-1])
        if m == 3:
            assert len(wire) == min(r[3] for r in records[-4:])
    with output.open("w", newline="") as dst:
        writer = csv.writer(dst)
        writer.writerow(
            [
                "scenario",
                "strategy",
                "wire_mode",
                "bytes",
                "simavr_encode_us",
                "host_decode_us",
                "wire_hex",
            ]
        )
        writer.writerows(records)
    with output.with_name(output.stem + "-samples.csv").open("w", newline="") as dst:
        writer = csv.writer(dst)
        writer.writerow(
            [
                "scenario",
                "strategy",
                "index",
                "flight",
                "decoded_flight",
                "sensor",
                "decoded_sensor",
                "ms",
                "decoded_ms",
                "centi_C",
                "decoded_centi_C",
                "flags",
                "decoded_flags",
            ]
        )
        writer.writerows(observations)


if __name__ == "__main__":
    bench(base / "../ground-station-wasm/dist/arduino/SateLink", Path(sys.argv[1]))
