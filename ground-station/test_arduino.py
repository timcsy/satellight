import io
import shutil
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

from receiver import Receiver
from telemetry import packet

SOURCE = r"""
#include <SatellightText.h>
#include <cstdio>
struct Output {
  size_t write(const uint8_t *b, size_t n) { return fwrite(b,1,n,stdout); }
};
int main(int argc, char **argv) {
  Output port;
  SatellightText::Frame f;
  if (argc != 3) return 2;
  bool ok = argv[1][0]=='J' ? SatellightText::unitJ(argv[2],18,1,1000,f)
                           : SatellightText::unitK(argv[2],18,1,42,1000,f);
  if (ok && !f.sendTo(port)) return 3;
  return 0;
}
"""


@unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
class TestArduino(unittest.TestCase):
    def test_cpp_frames(self):
        inc = Path(__file__).resolve().parents[1] / "ground-station-wasm/dist/arduino/SateLink/src"
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "test.cpp"
            src.write_text(SOURCE)
            exe = Path(tmp) / "test.exe"
            subprocess.run(
                ["c++", "-std=c++11", "-I", str(inc), str(src), "-o", str(exe)],
                check=True,
            )
            for prefix, seq in [("$Temp,", 42), ("SECEP,4294967295,TEMP,", 4294967295)]:
                mode = "K" if seq == 42 else "J"
                for value, raw in [
                    ("26.31", 2631),
                    ("-0.01", -1),
                    ("-327.68", -32768),
                    ("327.67", 32767),
                    ("NA", None),
                ]:
                    data = subprocess.check_output(
                        [str(exe), mode, prefix + value + "\r\n"]
                    )
                    expected = packet(
                        35,
                        struct.pack("<Bh", 18, raw or 0),
                        seq,
                        1000,
                        4 if raw is None else 1,
                    )
                    self.assertEqual(data, expected)
                    self.assertEqual(Receiver(io.BytesIO()).feed(data)[0].sequence, seq)
                for value in [
                    "",
                    "2X.31",
                    "2.1",
                    "0.001",
                    "327.68",
                    "-327.69",
                    "NA,0",
                    "2.10\nX",
                ]:
                    self.assertEqual(
                        subprocess.check_output([str(exe), mode, prefix + value]), b""
                    )
            for s in ["SECEP,4294967296,TEMP,1.00", "SECEP,1,ADC,1.00", "$Temp,1.00"]:
                self.assertFalse(subprocess.check_output([str(exe), "J", s]))

    def test_batch(self):
        from telemetry import Decoder
        from temperature_batch import export, unpack

        inc = Path(__file__).resolve().parents[1] / "ground-station-wasm/dist/arduino/SateLink/src"
        code = (
            SOURCE.split("int main")[0]
            + r"""
#include <TemperatureBatch.h>
using namespace SatellightText;
int main(){
  Output o;
  uint32_t seq=0;
  TemperatureBatch<5> a(18,1,seq,450);
  TemperatureBatch<2> b(19,1,seq,200);
  Every fast(50), down(100), slow(1000);
  unsigned samples=0;
  for(unsigned i=1;i<=2000;i++){
    if(fast.due(i))++samples;
    if(down.due(i))a.add(o,i,2600+samples);
    if(slow.due(i))b.add(o,i,-25);
    a.poll(o,i);b.poll(o,i);
  }
  b.flush(o);
  a.add(o,0xfffffff0,-32768); a.add(o,0x10,32767);
  a.add(o,0x20,0,false);
  return samples==40?0:1;
}
"""
        )
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "batch.cpp"
            src.write_text(code)
            exe = Path(tmp) / "test.exe"
            subprocess.run(
                ["c++", "-std=c++11", "-I", str(inc), str(src), "-o", str(exe)],
                check=True,
            )
            data = subprocess.check_output([str(exe)])
        frames = Receiver(io.BytesIO()).feed(data)
        self.assertEqual([f.sequence for f in frames], list(range(8)))
        self.assertEqual(
            [f.kind for f in frames], [226, 226, 35, 226, 226, 35, 226, 35]
        )
        self.assertEqual(
            unpack(frames[6].payload, 16)[1], [(0xFFFFFFF0, -32768), (16, 32767)]
        )
        self.assertEqual(frames[6].payload[2], 0)
        self.assertEqual(frames[-1].flags, 4)
        self.assertEqual(
            [
                pair
                for f in frames[:6]
                if f.kind == 226
                for pair in unpack(f.payload, f.uptime_ms)[1]
            ],
            [(100 * i, 2600 + 2 * i) for i in range(1, 21)],
        )
        d = Decoder(True)
        # Corrupt the second batch. Drop the third batch; subsequent frames stand alone.
        bad = bytearray(data)
        bad[38 + 20] ^= 1
        reader = Receiver(io.BytesIO())
        for f in reader.feed(bad[:100] + bad[138:176]):
            d.consume(f, 1)
        self.assertEqual(reader.counts["crc"], 1)
        self.assertEqual(d.values["Tin"], 26.4)
        self.assertEqual(d.stats["gap"], 2)
        csv = io.StringIO()
        export(io.BytesIO(data), csv)
        self.assertEqual(len(csv.getvalue().splitlines()), 26)
        self.assertTrue(csv.getvalue().splitlines()[-1].endswith(",18,,4"))
        with self.assertRaises(ValueError):
            unpack(frames[0].payload[:-1], 0)

    def test_fast_print_policies(self):
        from temperature_batch import unpack

        inc = Path(__file__).resolve().parents[1] / "ground-station-wasm/dist/arduino/SateLink/src"
        code = (
            SOURCE.split("int main")[0]
            + r"""
uint32_t millis(){ return 1234; }
#include <FastPrint.h>
#include <TemperatureBatch.h>
#include <cassert>
#include <cmath>
using namespace SatellightText;
struct Wrong {
  int32_t operator()(int16_t, int16_t) const { return 0; }
};
struct Partial {
  size_t write(const uint8_t *, size_t n) { return n-1; }
};
struct Student {
  template<class Port> Status submit(Port &p, const Reading &r) {
    return r.sequence%2 ? Skipped : Immediate().submit(p,r);
  }
};
int main(){
  Output o;
  FastPrint<Output> j(o);
  assert(!j.println("UNKNOWN"));
  j.print("SECEP,"); j.print(-1); j.print(",TEMP,"); assert(!j.println(0.0,2));
  j.print("SECEP,"); j.print(1); j.print(",X,"); assert(!j.println(12.0,2));
  assert(j.errors()==3);
  j.print("SECEP,"); j.print(42u); j.print(",TEMP,"); assert(j.println(26.31f,2));
  assert(j.println("SECEP,43,TEMP,-0.01"));
  j.print("SECEP,"); j.print(44ul); j.print(",TEMP,"); assert(j.println("NA"));
  FastPrint<Output> k(o,UnitK,19,2);
  k.print("$Temp,"); assert(!k.println(NAN,2));
  k.print("$Temp,"); assert(!k.println(1.1,1));
  k.print("$Temp,"); assert(!k.println(327.68,2));
  k.print("$Temp,"); assert(k.println(-327.68f,2));
  assert(k.println("$Temp,327.67"));
  FastPrint<Output,Student> custom(o);
  assert(custom.println("SECEP,1,TEMP,21.40") && custom.status()==Skipped);
  assert(custom.println("SECEP,2,TEMP,21.51") && custom.status()==Sent);
  Partial partial;
  FastPrint<Partial> fail(partial);
  assert(!fail.println("SECEP,1,TEMP,12.00") && fail.status()==ShortWrite);
  uint32_t seq=3;
  TemperatureBatch<3,Wrong> batch(18,1,seq,500);
  batch.add(o,100,2000);batch.add(o,200,2001);batch.add(o,300,2005);
  assert(!batch.pending());
}
"""
        )
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "typed.cpp"
            src.write_text(code)
            exe = Path(tmp) / "typed.exe"
            subprocess.run(
                ["c++", "-O2", "-std=c++11", "-I", str(inc), str(src), "-o", str(exe)],
                check=True,
            )
            data = subprocess.check_output([str(exe)])
        reader = Receiver(io.BytesIO())
        frames = reader.feed(data, eof=True)
        self.assertFalse(reader.counts)
        self.assertEqual([f.sequence for f in frames], [42, 43, 44, 1, 2, 2, 3])
        self.assertEqual(
            [struct.unpack("<Bh", f.payload) for f in frames[:-1]],
            [(18, 2631), (18, -1), (18, 0), (19, -32768), (19, 32767), (18, 2151)],
        )
        self.assertEqual(frames[2].flags, 4)
        self.assertEqual(frames[-1].payload[2], 0)
        self.assertEqual(
            unpack(frames[-1].payload, 300)[1], [(100, 2000), (200, 2001), (300, 2005)]
        )
