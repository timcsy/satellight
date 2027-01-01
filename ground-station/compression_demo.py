"""Replay one 30-minute simulator flight through the C++ classroom library."""

import argparse
import csv
import io
import json
import struct
import subprocess
import tempfile
from pathlib import Path

from receiver import Receiver
from telemetry import Simulator
from temperature_batch import export

CPP = r"""
#include <TemperatureBatch.h>
#include <cstdio>
struct Port {
  size_t write(const uint8_t *p,size_t n) {
    printf("%zu ",n);
    for (size_t i=0;i<n;++i) printf("%02x",p[i]);
    puts("");
    return n;
  }
};
int main() {
  Port port;
  int mode,n,sid; unsigned long initial;
  while (scanf("%d%d%d%lu",&mode,&n,&sid,&initial)==4) {
    uint32_t seq=initial;
    SatellightText::TemperatureBatch<32> batch(sid,123,seq,65535);
    batch.setPacking(SatellightText::Packing(mode));
    for(int i=0;i<n;i++){
      unsigned long t; int v;
      if(scanf("%lu%d",&t,&v)!=2)return 1;
      if(!batch.add(port,t,v==99999?0:v,v!=99999))return 2;
    }
    if(!batch.flush(port))return 3;
  }
}
"""


def encode(exe, cases, sequential=False):
    lines = []
    for index, (mode, sid, rows) in enumerate(cases):
        lines.append(f"{mode} {len(rows)} {sid} {index if sequential else 4294967295}")
        lines.extend(f"{t} {x if x is not None else 99999}" for t, x in rows)
    output = subprocess.check_output(
        [str(exe)], input="\n".join(lines) + "\n", text=True
    )
    blobs = []
    for line in output.splitlines():
        n, data = line.split()
        blob = bytes.fromhex(data)
        assert len(blob) == int(n)
        blobs.append(blob)
    return blobs


def compile_sender(root):
    src = root / "codec.cpp"
    exe = src.with_suffix(".exe")
    src.write_text(CPP)
    inc = Path(__file__).resolve().parents[1] / "ground-station-wasm/dist/arduino/SateLink/src"
    subprocess.run(
        ["c++", "-std=c++11", "-O2", "-I", str(inc), str(src), "-o", str(exe)],
        check=True,
    )
    return exe


def simulate(exe, folder):
    sim = Simulator()
    rx = Receiver(io.BytesIO())
    series = {18: [], 19: [], 20: []}
    original = []
    with (folder / "source.bin").open("wb") as raw:
        for _ in range(1801):
            data = sim.tick()
            raw.write(data)
            for f in rx.feed(data):
                if f.kind != 35:
                    continue
                sid, x = struct.unpack("<Bh", f.payload)
                assert f.flags == 1 and f.flight_id == 1
                series[sid].append((f.uptime_ms, x))
                original.append([f.flight_id, f.sequence, f.uptime_ms, sid, x, f.flags])
    with (folder / "original.csv").open("w", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(
            [
                "source_flight",
                "source_sequence",
                "uptime_ms",
                "sensor",
                "centi_C",
                "flags",
            ]
        )
        writer.writerows(original)
    report = {
        "simulated": True,
        "source_flight": 1,
        "derived_flight": 123,
        "samples": len(original),
        "unbatched_temperature_bytes": 24 * len(original),
        "period_ms": 1000,
        "source": "Simulator.tick, default scene, seconds 0..1800",
        "comparison": "Exact ordered (sensor, uptime_ms, centi_C, flags) per sensor. All valid. Reframed with new sequence numbers.",
    }
    for n in (5, 16):
        sizes = {}
        for m, name in enumerate(["DELTA", "PACKED_DELTA", "DELTA_OF_DELTA", "AUTO"]):
            cases = [
                (m, sid, arr[a : a + n])
                for a in range(0, 1801, n)
                for sid, arr in series.items()
            ]
            frames = encode(exe, cases, sequential=True)
            assert len(frames) == len(cases)
            stream = b"".join(frames)
            sizes[name] = len(stream)
            target = folder / f"{name}-{n}"
            target.with_suffix(".bin").write_bytes(stream)
            buf = io.StringIO()
            errors = export(io.BytesIO(stream), buf)
            assert not errors, errors
            target.with_suffix(".csv").write_bytes(buf.getvalue().encode("ascii"))
            restored = [
                list(map(int, r))
                for r in list(csv.reader(io.StringIO(buf.getvalue())))[1:]
            ]
            expected = [
                [123, seq, t, sid, x, 1]
                for seq, (_, sid, rows) in enumerate(cases)
                for t, x in rows
            ]
            assert expected == restored
        report[str(n)] = sizes
    (folder / "manifest.json").write_text(json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    folder = parser.parse_args().output
    folder.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        print(simulate(compile_sender(Path(tmp)), folder))
