"""Run an Arduino Uno firmware benchmark in simavr. Requires arduino-cli and simavr."""

import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

base = Path(__file__).resolve().parent
for i, name in enumerate(
    [
        "original",
        "adapter-text",
        "adapter-bin",
        "direct-text",
        "direct-bin",
        "typed-print",
        "SateLink-text",
        "SateLink-bin",
        "SateLink-debug",
    ]
):
    with TemporaryDirectory() as tmp:
        cmd = [
            "arduino-cli",
            "compile",
            "-b",
            "arduino:avr:uno",
            "--library",
            str(base / "../ground-station-wasm/dist/arduino/SateLink"),
            "--build-property",
            f"compiler.cpp.extra_flags=-DCASE={i}",
            "--output-dir",
            tmp,
            str(base / "bench"),
        ]
        result = subprocess.check_output(cmd, text=True)
        print(name, result.splitlines()[:2], flush=True)
        p = subprocess.Popen(
            [
                "simavr",
                "-m",
                "atmega328p",
                "-f",
                "16000000",
                str(Path(tmp) / "bench.ino.elf"),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        try:
            out = p.communicate(timeout=0.4)[0]
        except subprocess.TimeoutExpired:
            p.terminate()
            out = p.communicate()[0]
        m = re.search(rb"CYCLES=(\d+) HEX=([0-9A-F]+) END", out)
        assert m, out
        payload = bytes.fromhex(m[2].decode())
        print(int(m[1]), payload.hex(), flush=True)
        if i in (0, 1, 3, 6):
            assert payload == b"SECEP,42,TEMP,26.31\r\n"
        if i == 2:
            reference = payload
        if i in (4, 5, 7, 8):
            assert reference == payload
