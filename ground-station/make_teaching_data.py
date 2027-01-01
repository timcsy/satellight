"""Build both classroom rates from a single independent 30-minute simulated flight."""

import argparse
import json
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory

from archive import legacy_line
from br_export import export_folder
from replay_br import validate
from station import DEFAULT, Run
from telemetry import Simulator


def generate(output):
    output.mkdir(parents=True, exist_ok=False)
    sim = Simulator()
    with TemporaryDirectory() as temp:
        folder = Path(temp) / "lesson-sim"
        run = Run(folder, DEFAULT, "sim")
        try:
            for i in range(1801):
                run.ingest(sim.tick(), 1800000000 + i)
        finally:
            run.close()
        source = (folder / "rx.bin").read_bytes()
        (output / "Satellight-sim-v1.bin").write_bytes(source)
        for seconds in (1, 5):
            target = output / f"BalloonReceiver-sim-{seconds}s.zip"
            target.write_bytes(export_folder(folder, seconds))
            dest = output / f"{seconds}s"
            with zipfile.ZipFile(target) as z:
                z.extractall(dest)
            events = validate(dest)
            meta = json.loads((dest / "manifest.json").read_text())
            assert len(events) == 1800 // seconds + 1
            assert set(meta["counts"].values()) == {len(events)}
            assert all(
                legacy_line(line)[0] in (32, 35, 64)
                for _, payload in events
                for line in payload.splitlines()
            )
            print(
                target, len(events), "groups", meta["segments"], "BR files", meta["rx"]
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    generate(parser.parse_args().output)
