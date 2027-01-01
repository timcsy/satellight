"""Check the packaged SateLink API on the Uno core with real Print and AVR CRC."""

import argparse
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

SKETCH = r"""
#include <SateLink.h>
struct Capture : Print {
  uint8_t b[160]; unsigned n=0;
  using Print::write;
  size_t write(uint8_t v) override {
    if (n>=sizeof b) return 0;
    b[n++]=v;
    return 1;
  }
  void dump(){
    Serial.print("DATA=");
    for(unsigned i=0;i<n;i++){
      if(b[i]<16)Serial.write('0');
      Serial.print(b[i],HEX);
    }
    Serial.println(" END");
    n=0;
  }
} rf,usb;
void setup() {
  Serial.begin(115200);
  uint32_t ids[]={0,9,10,65535,65536,4294967295UL};
  for(int mode=0;mode<=1;mode++){
    Telemetry.begin(rf,mode);
    if(mode)Telemetry.setDebug(usb);
    for(uint32_t id:ids){
      Telemetry.print("SECEP,");
      Telemetry.print(id);
      Telemetry.print(",TEMP,");
      Telemetry.println(-4.25f,2);
    }
    rf.dump();
    if(mode)usb.dump();
  }
  Telemetry.disableDebug();
  Telemetry.println("SECEP,1,TEMP,NA");
  Telemetry.println("SECEP,2,TEMP,-327.68");
  Telemetry.println("SECEP,3,TEMP,327.67");
  rf.dump();
  Telemetry.begin(rf,true,SateLink::UnitK,19,0xabcdef01UL);
  Telemetry.setCompression(DELTA);
  Telemetry.setKeyframeInterval(3);
  int readings[]={2000,2001,1999,100,1234,3000};
  for(int raw: readings) {
    Telemetry.print("$Temp,");
    Telemetry.println(raw/100.0f,2);
  }
  rf.dump();
  SateLink::Compression choices[]={PACKED_DELTA,DELTA_OF_DELTA,AUTO};
  for (SateLink::Compression choice:choices) {
    Telemetry.begin(rf,true);
    Telemetry.setCompression(choice,2000);
    Telemetry.setKeyframeInterval(16);
    noInterrupts();
    for (int j=0;j<16;j++)
      Telemetry.printf("SECEP,%lu,TEMP,%.2f",j+1,26+j*0.05);
    interrupts();
    rf.dump();
  }
  Serial.flush();
}
void loop(){}
"""


def check(lib):
    import io
    import struct

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ground-station"))
    from receiver import Receiver
    from temperature_batch import unpack

    with TemporaryDirectory() as tmp:
        src = Path(tmp) / "probe"
        src.mkdir()
        (src / "probe.ino").write_text(SKETCH)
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
                str(src),
            ],
            check=True,
        )
        proc = subprocess.Popen(
            [
                "simavr",
                "-m",
                "atmega328p",
                "-f",
                "16000000",
                str(Path(tmp) / "probe.ino.elf"),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        try:
            data = proc.communicate(timeout=1)[0]
        except subprocess.TimeoutExpired:
            proc.terminate()
            data = proc.communicate()[0]
    rows = [
        bytes.fromhex(v.decode())
        for v in re.findall(
            rb"DATA=([\dA-F]+) END", re.sub(rb"\x1b\[[0-9;]*m|[\r\n]", b"", data)
        )
    ]
    assert len(rows) == 8, data
    ids = [0, 9, 10, 65535, 65536, 4294967295]
    assert (
        rows[0]
        == rows[2]
        == b"".join(f"SECEP,{n},TEMP,-4.25\r\n".encode() for n in ids)
    )
    reader = Receiver(io.BytesIO())
    frames = reader.feed(rows[1] + rows[3] + rows[4], eof=True)
    assert not reader.counts and len(frames) == 11
    assert [r.sequence for r in frames[:6]] == ids
    assert all(r.payload == struct.pack("<Bh", 18, -425) for r in frames[:6])
    assert frames[6].flags == 4
    assert [struct.unpack("<Bh", r.payload)[1] for r in frames[6:9]] == [
        0,
        -32768,
        32767,
    ]
    assert [r.payload[2] for r in frames[-2:]] == [1, 0]
    assert [
        value for r in frames[-2:] for _, value in unpack(r.payload, r.uptime_ms)[1]
    ] == [2000, 2001, 1999, 100, 1234, 3000]
    for wire, mode in zip(rows[5:], (1, 2, 2), strict=True):
        (f,) = reader.feed(wire, eof=True)
        assert f.kind == 0xE3 and f.payload[2] == mode
        assert unpack(f.payload, f.uptime_ms, f.kind) == (
            18,
            [(f.uptime_ms, 2600 + i * 5) for i in range(16)],
        )
    print("PASS: Telemetry packed first, second and automatic modes")
    print(
        "PASS: AVR text, USB mirror, uint32 limits, quality, int16 limits, E2 delta and absolute"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "library", type=Path, nargs="?", default=Path(__file__).parent / "../ground-station-wasm/dist/arduino/SateLink"
    )
    check(parser.parse_args().library.resolve())
