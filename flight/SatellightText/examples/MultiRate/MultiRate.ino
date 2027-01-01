#include <TemperatureBatch.h>
#ifndef BINARY_MODE
#define BINARY_MODE 0
#endif
using namespace SatellightText;
Every fast(50), slow(1000), transmit(100);
uint32_t seq=1;
TemperatureBatch<5> inside(18,1,seq,450);
TemperatureBatch<2> outside(19,1,seq,250);
int16_t sample=2600;
void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}
void loop() {
  uint32_t now=millis();
  bool ok=true;
  if (fast.due(now)) {
    // Simulated 20 Hz input. Record each original sample here for local storage.
    sample=2600+(now/50)%100;
  }
  bool sendInside=transmit.due(now);
  bool sendOutside=slow.due(now);
#if BINARY_MODE
  if (sendInside && !inside.add(Serial,now,sample)) ok=false;
  if (sendOutside && !outside.add(Serial,now,1800)) ok=false;
  if (!inside.poll(Serial,now)) ok=false;
  if (!outside.poll(Serial,now)) ok=false;
#else
  // Unit J has no sensor ID. Separate classroom tags avoid mixing channels.
  if (sendInside) { Serial.print("$Tin,"); Serial.println(sample/100.0,2); }
  if (sendOutside) Serial.println("$Tout,18.00");
#endif
  if (!ok) digitalWrite(LED_BUILTIN,HIGH);
}
