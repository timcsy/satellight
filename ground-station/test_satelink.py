"""Exercise the public Arduino interface against Python ground-station decoding."""

import io
import shutil
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

from receiver import Receiver
from telemetry import packet
from temperature_batch import unpack

# Arduino-compatible Print surface with a controllable clock and memory UART.
ARDUINO = r"""
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
extern uint32_t clockMs;
inline uint32_t millis(){ return clockMs; }
struct Print {
  std::string bytes;
  bool blocked=false;
  virtual size_t write(uint8_t b){
    if(blocked) return 0;
    bytes.push_back(char(b));
    return 1;
  }
  size_t write(const uint8_t *data,size_t n) {
    size_t i=0;
    while(i<n && write(data[i])) ++i;
    return i;
  }
  size_t print(const char *s){return write((const uint8_t*)s,strlen(s));}
  template<class T> size_t print(T v){return print(std::to_string(v).c_str());}
  size_t println(const char *s){return print(s)+print("\r\n");}
  size_t println(){return print("\r\n");}
  size_t println(double x,int d){size_t n=print(x,d);return n+println();}
  size_t print(double x,int d){
    char s[80];snprintf(s,sizeof s,"%.*f",d,x);return print((const char*)s);
  }
};
"""

PROGRAM = r"""
#include <SateLink.h>
#include <cassert>
uint32_t clockMs=0;
extern SateLink::Channel *other();
struct OnlyByte: Print {size_t write(uint8_t b) override {return Print::write(b);}};
int main(){
  Print usb,rf;
  assert(other()==&Telemetry);
  assert(!Telemetry.println("test"));
  assert(Telemetry.begin(rf,0));
  assert(!Telemetry.setDebug(rf));
  assert(Telemetry.setDebug(usb));
  assert(!Telemetry.setCompression(DELTA));
  assert(Telemetry.println("Hello World"));
  assert(Telemetry.printf("SECEP,%lu,TEMP,%.2f",42,26.31));
  assert(rf.bytes=="Hello World\r\nSECEP,42,TEMP,26.31\r\n");
  assert(usb.bytes==rf.bytes);
  usb.bytes.clear();rf.bytes.clear();
  assert(Telemetry.begin(rf,1));
  assert(Telemetry.setDebug(usb));
  assert(!Telemetry.setSampleRate(1001));
  assert(Telemetry.setSampleRate(10));
  clockMs=0xfffffff0;
  Telemetry.print("SECEP,"); Telemetry.print(42u);
  Telemetry.print(",TEMP,"); assert(Telemetry.println(26.31f,2));
  clockMs+=50;
  assert(Telemetry.println("SECEP,43,TEMP,26.32"));
  assert(Telemetry.status()==SateLink::Skipped);
  clockMs+=50;
  assert(Telemetry.println("SECEP,44,TEMP,NA"));
  assert(usb.bytes=="SECEP,42,TEMP,26.31\r\nSECEP,43,TEMP,26.32\r\nSECEP,44,TEMP,NA\r\n");
  Telemetry.disableDebug();
  assert(Telemetry.setSampleRate(0));
  assert(!Telemetry.println("SECEP,45,WRONG,0"));
  assert(!Telemetry.printf("%s",1,0));
  assert(Telemetry.errors()==2);
  assert(Telemetry.begin(rf,1,SateLink::UnitK,19,2,90));
  assert(Telemetry.printf("$Temp,%.2f",-1.75));
  assert(Telemetry.begin(rf,1));
  assert(!Telemetry.setKeyframeInterval(0) && !Telemetry.setKeyframeInterval(33));
  assert(Telemetry.setKeyframeInterval(3));
  assert(Telemetry.setCompression(DELTA,400));
  for(unsigned i=1;i<=4;i++){
    clockMs=i*100;
    assert(Telemetry.printf("SECEP,%lu,TEMP,%.2f",i,20+i/100.0));
    assert(Telemetry.status()==(i==3?SateLink::Sent:SateLink::Buffered));
  }
  assert(!Telemetry.setCompression(SateLink::OFF));
  clockMs=799;assert(Telemetry.poll() && Telemetry.status()==SateLink::Buffered);
  clockMs=800;assert(Telemetry.poll() && Telemetry.status()==SateLink::Sent);
  assert(Telemetry.println("SECEP,5,TEMP,20.05"));
  assert(Telemetry.flush());
  assert(Telemetry.println("SECEP,6,TEMP,20.06"));
  OnlyByte limited;
  assert(Telemetry.begin(limited,1)); // old pending batch goes to previous port
  assert(Telemetry.println("SECEP,1,TEMP,15.00"));
  assert(limited.bytes.size()==24);
  limited.blocked=true;
  assert(!Telemetry.println("SECEP,2,TEMP,15.00"));
  assert(Telemetry.status()==SateLink::ShortWrite);
  // Compare the optimized gate to the original phase rule across wrap,
  // oversampling, missed slots, fractional spacing and long pauses.
  Print timeline;
  for(uint32_t hz: {1u,3u,10u,104u,999u,1000u}){
    assert(Telemetry.begin(timeline,false));
    assert(Telemetry.setSampleRate(hz));
    uint32_t last=0,phase=0;
    clockMs=0xffffff00;
    for(uint32_t i=0;i<2500;i++){
      clockMs+=(i%151==0 ? 1001u : i%31);
      uint32_t dt=clockMs-last;
      bool expected=!i || dt>=1000 || dt*hz+phase>=1000;
      if(expected){ phase=i?((dt%1000)*hz+phase)%1000:0;last=clockMs; }
      assert(Telemetry.println("x"));
      assert((Telemetry.status()==SateLink::Sent)==expected);
    }
  }
  fwrite(rf.bytes.data(),1,rf.bytes.size(),stdout);
}
"""


@unittest.skipUnless(shutil.which("c++"), "C++ compiler required")
class SateLinkTests(unittest.TestCase):
    def test_public_api(self):
        inc = Path(__file__).resolve().parents[1] / "ground-station-wasm/dist/arduino/SateLink/src"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "Arduino.h").write_text(ARDUINO)
            (root / "test.cpp").write_text(PROGRAM)
            (root / "other.cpp").write_text(
                "#include <SateLink.h>\nSateLink::Channel *other(){return &Telemetry;}"
            )
            subprocess.run(
                [
                    "c++",
                    "-std=c++11",
                    "-O2",
                    "-I.",
                    "-I",
                    str(inc),
                    "test.cpp",
                    "other.cpp",
                    "-o",
                    "test.exe",
                ],
                cwd=root,
                check=True,
            )
            raw = subprocess.check_output([str(root / "test.exe")])
        reader = Receiver(io.BytesIO())
        frames = reader.feed(raw, eof=True)
        self.assertFalse(reader.counts)
        self.assertEqual(
            raw[:24], packet(35, struct.pack("<Bh", 18, 2631), 42, 0xFFFFFFF0)
        )
        self.assertEqual([f.sequence for f in frames], [42, 44, 90, 1, 2, 3, 4])
        self.assertEqual(frames[1].flags, 4)
        self.assertEqual(frames[2].payload, struct.pack("<Bh", 19, -175))
        self.assertEqual(
            unpack(frames[3].payload, frames[3].uptime_ms)[1],
            [(100, 2001), (200, 2002), (300, 2003)],
        )
        self.assertEqual(
            [struct.unpack("<Bh", f.payload)[1] for f in frames[4:]], [2004, 2005, 2006]
        )
