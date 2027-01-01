"""Compare OFF and AUTO over four seconds, including polling across millis wrap."""

import re
import subprocess
import tempfile
from pathlib import Path

base = Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(
        [
            "arduino-cli",
            "compile",
            "--fqbn",
            "arduino:avr:uno",
            "--library",
            str(base / "../ground-station-wasm/dist/arduino/SateLink"),
            "--output-dir",
            tmp,
            str(base / "sensor_bench"),
        ],
        check=True,
    )
    with subprocess.Popen(
        [
            "simavr",
            "-m",
            "atmega328p",
            "-f",
            "16000000",
            str(Path(tmp) / "sensor_bench.ino.elf"),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    ) as p:
        try:
            output = p.communicate(timeout=4)[0]
        except subprocess.TimeoutExpired:
            p.terminate()
            output = p.communicate()[0]
    results = re.findall(rb"E4 (\d+) (\d+) (\d+) 4 20 16 200 100 END", output)
    assert [m for m, t, n in results] == [b"0", b"4"], output
    assert int(results[1][2]) < int(results[0][2])
    for m, t, n in results:
        print("mode %d, %d us, %d bytes" % tuple(map(int, (m, t, n))))
