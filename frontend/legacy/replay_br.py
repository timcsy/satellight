"""Offline classroom replay. With no arguments, only validate the exported archive."""

import argparse
import csv
import time
from pathlib import Path


def validate(folder):
    (file,) = list((folder / "Log").glob("SerialPortRx*.log"))
    raw = file.read_bytes()
    if not raw or raw != b"".join(
        f.read_bytes()
        for f in sorted(
            (folder / "Log").glob("BR_*.log"), key=lambda f: int(f.stem[18:])
        )
    ):
        raise ValueError("RX 與 BR 分段不符")
    events = []
    offset = 0
    with (folder / "timeline.csv").open() as fp:
        for row in csv.DictReader(fp):
            t, start, n = map(int, (row["offset_ms"], row["start"], row["length"]))
            if (
                start != offset
                or n <= 0
                or start + n > len(raw)
                or t < 0
                or (events and t <= events[-1][0])
            ):
                raise ValueError("時間索引錯誤")
            payload = raw[start : start + n]
            for line in payload.splitlines(keepends=True):
                line.decode("ascii")
                if not line.startswith(
                    (b"$Temp,", b"$ADC,", b"$GPGGA,")
                ) or not line.endswith(b"\r\n"):
                    raise ValueError("格式錯誤")
                if line.startswith(b"$GPGGA,"):
                    body, check = line[1:-2].split(b"*")
                    xor = 0
                    for b in body:
                        xor ^= b
                    if check != f"{xor:02X}".encode():
                        raise ValueError("NMEA checksum 錯誤")
            events.append((t, payload))
            offset += n
    if offset != len(raw):
        raise ValueError("缺少索引")
    return events


def compare(folder, capture, *, file_mode=False):
    """Compare one isolated BalloonReceiver session after closing the EXE."""

    def read(base, pattern):
        files = sorted(base.glob(pattern))
        if not files:
            return None
        return b"".join(path.read_bytes() for path in files)

    ok = True
    patterns = ["BR_*.log", "GPGGA_*.log"]
    if not file_mode:
        patterns.insert(0, "SerialPortRx*.log")
    for pattern in patterns:
        expected = read(folder / "Log", pattern)
        if expected is None:
            continue
        actual = read(capture, pattern)
        if actual == expected:
            print(pattern, "MATCH", len(expected))
        else:
            ok = False
            if actual is None:
                print(pattern, "MISSING")
            else:
                diff = next(
                    (i for i, (a, b) in enumerate(zip(expected, actual)) if a != b),
                    min(len(expected), len(actual)),
                )
                print(
                    pattern,
                    "DIFFER at byte",
                    diff,
                    "expected",
                    len(expected),
                    "received",
                    len(actual),
                )
    return ok


def replay(events, port):
    start = time.monotonic()
    for t, payload in events:
        time.sleep(max(0, start + t / 1000 - time.monotonic()))
        if port.write(payload) != len(payload):
            raise IOError("未完整送出")
        port.flush()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    source = p.add_mutually_exclusive_group()
    source.add_argument("--virtual-port")
    source.add_argument("--compare", type=Path)
    source.add_argument("--compare-file", type=Path)
    p.add_argument("--baud", type=int, default=9600)
    args = p.parse_args()
    events = validate(Path(__file__).resolve().parent)
    print("Verified replay groups:", len(events))
    capture = args.compare or args.compare_file
    if capture:
        ok = compare(
            Path(__file__).resolve().parent, capture, file_mode=bool(args.compare_file)
        )
        raise SystemExit(0 if ok else 1)
    if args.virtual_port:
        import serial

        with serial.Serial(args.virtual_port, args.baud, write_timeout=5) as port:
            replay(events, port)
