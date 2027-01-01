// Uno only. Timer1 counts CPU cycles for a memory sink, not UART latency.
#include <FastPrint.h>
#ifndef CASE
#define CASE 0
#endif
struct Sink : Print {
  using Print::write;
  uint8_t data[80], n=0;
  size_t write(uint8_t b) override { data[n++]=b; return 1; }
} sink;
#if CASE >= 6
#include <SateLink.h>
#define linkOut Telemetry
#if CASE == 8
Sink usb;
#endif
#elif CASE == 1 || CASE == 2
SatellightText::Link linkOut(sink, CASE == 2, SatellightText::UnitJ);
#elif CASE == 5
SatellightText::FastPrint<Sink> linkOut(sink);
#else
Sink &linkOut = sink;
#endif
volatile uint32_t seq=42;
volatile int16_t raw=2631;
void setup() {
  Serial.begin(115200);
#if CASE >= 6
  Telemetry.begin(sink,CASE != 6);
#if CASE == 8
  Telemetry.setDebug(usb);
#endif
#endif
  noInterrupts();
  TCCR1A=0; TCCR1B=1;
  TCNT1=0;
  uint32_t s=seq;
  int16_t v=raw;
#if CASE < 3 || CASE >= 5
  linkOut.print("SECEP,");
  linkOut.print(s);
  linkOut.print(",TEMP,");
  linkOut.println(v / 100.0, 2);
#else
  SatellightText::sendTemperature<CASE == 4>(sink,s,v,true,millis());
#endif
  uint16_t cycles=TCNT1;
  interrupts();
  Serial.print("CYCLES="); Serial.print(cycles); Serial.print(" HEX=");
  for (uint8_t i=0; i<sink.n; i++) {
    if(sink.data[i]<16) Serial.print('0');
    Serial.print(sink.data[i], HEX);
  }
  Serial.println(" END"); Serial.flush();
}
void loop() {}
