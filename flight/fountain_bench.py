"""Time the incremental GF encoder on a simulated 16 MHz Arduino Mega."""

import re
import subprocess
import tempfile
from pathlib import Path

SKETCH = r"""
#include <Fountain.h>
SateLink::Fountain code;
SateLink::SlidingFountain sliding;
SateLink::LayeredFountain layered;
volatile uint16_t selected=0;
uint8_t input[119];
void setup(){
  Serial.begin(115200);
  uint8_t sizes[]={48,119};
  for(uint8_t n : sizes){
    for(uint8_t i=0;i<n;i++)input[i]=i*13+7;
    code.limit=12;
    uint32_t start=micros();
    for(code.row=0;code.row<12;code.row+=4){
      code.beginRows();
      for(uint8_t i=0;i<16;i++)code.mix(input,n);
    }
    uint32_t elapsed=micros()-start;
    Serial.print("RESULT ");Serial.print(n);Serial.print(" ");
    Serial.print(elapsed);Serial.print(" ");Serial.print(sizeof code);
    Serial.print(" ");Serial.print(code.sum[3][n-1]);Serial.println(" END");
    Serial.flush();
    for(uint8_t i=0;i<192;i++)sliding.remember(100+i*2);
    start=micros();
    sliding.prepare(false);
    uint16_t reads=0;
    do {
      while(sliding.column<sliding.count){
        selected=sliding.slot();
        input[0]=uint8_t(selected);
        sliding.mix(input,n);
        ++reads;
      }
    } while(sliding.slide());
    elapsed=micros()-start;
    Serial.print("SLIDE ");Serial.print(n);Serial.print(" ");
    Serial.print(elapsed);Serial.print(" ");Serial.print(sizeof sliding);
    Serial.print(" ");Serial.print(reads);Serial.println(" END");
    Serial.flush();
    sliding.clear();
    reads=0;
    uint16_t repairs=0;
    start=micros();
    for(uint8_t i=0;i<192;i++){
      layered.append(100+i*2,uint32_t(i)*107);
      if(layered.used-layered.next!=8)continue;
      layered.prepareLayer(false);
      do{
        while(layered.column<layered.count){
          selected=layered.sourceSlot();
          input[0]=uint8_t(selected);
          layered.mix(input,n);
          ++reads;
        }
        repairs+=min(4,layered.limit-layered.row);
        if(layered.row+4<layered.limit){
          layered.row+=4;layered.beginRows();
        }else if(layered.advanceLayer())break;
      }while(layered.limit);
    }
    elapsed=micros()-start;
    Serial.print("LAYER ");Serial.print(n);Serial.print(" ");
    Serial.print(elapsed);Serial.print(" ");Serial.print(sizeof layered);
    Serial.print(" ");Serial.print(reads);Serial.print(" ");Serial.print(repairs);
    Serial.println(" END"); Serial.flush();
    layered.discard();
  }
}
void loop(){}
"""


def run(progressive=False):
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        sketch = root / "probe"
        sketch.mkdir()
        code = SKETCH
        if progressive:
            # Hold the four critical groups fixed for a paired arithmetic benchmark.
            code = code.replace("LayeredFountain", "ProgressiveFountain").replace(
                "layered.append", "layered.phase=i<40?0:2; layered.append"
            ).replace("advanceLayer()", "advanceProgress()").replace(
                "layered.discard();", "layered.discard();layered.restart();"
            )
        (sketch / "probe.ino").write_text(code)
        lib = Path(__file__).resolve().parent / "../ground-station-wasm/dist/arduino/SateLink"
        subprocess.run(
            [
                "arduino-cli",
                "compile",
                "--fqbn",
                "arduino:avr:mega",
                "--library",
                str(lib),
                "--output-dir",
                str(root),
                str(sketch),
            ],
            check=True,
        )
        proc = subprocess.Popen(
            [
                "simavr",
                "-m",
                "atmega2560",
                "-f",
                "16000000",
                str(root / "probe.ino.elf"),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        try:
            out = proc.communicate(timeout=14)[0]
        except subprocess.TimeoutExpired:
            proc.terminate()
            out = proc.communicate()[0]
        rows = re.findall(rb"RESULT (\d+) (\d+) (\d+) (\d+) END", out)
        windows = re.findall(rb"SLIDE (\d+) (\d+) (\d+) (\d+) END", out)
        layers = re.findall(rb"LAYER (\d+) (\d+) (\d+) (\d+) (\d+) END", out)
        assert len(rows) == len(windows) == len(layers) == 2, out
        for row in layers:
            n, us, ram, reads, repairs = map(int, row)
            assert (reads, repairs) == ((560,164) if progressive else (480,144)), out
            print(
                f"{n} B, {'progressive' if progressive else 'layered'} 192+{repairs}, {us} us, {us / reads:.1f} us/mix, {ram} B SRAM"
            )
        for row in windows:
            n, us, ram, reads = map(int, row)
            assert reads == 560
            print(
                f"{n} B, sliding 192+140, {us} us, {us / reads:.1f} us/mix, {ram} B SRAM"
            )
        for row in rows:
            n, us, ram, check = map(int, row)
            assert check == {48: 136, 119: 31}[n]
            print(
                f"{n} B, 16+12, {us} us/group, {us / 48:.1f} us/mix, {ram} B SRAM, checksum {check}"
            )


if __name__ == "__main__":
    run()
    run(True)
