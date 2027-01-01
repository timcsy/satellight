#include <SateLink.h>
#ifndef BINARY_MODE
#define BINARY_MODE 0
#endif
// Independent classroom experiment. Try PACKED_DELTA and DELTA_OF_DELTA.
SateLink::Every clock10Hz(100);
uint32_t seq=1;
void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  bool ok=Telemetry.begin(Serial,BINARY_MODE);
#if BINARY_MODE
  ok=ok && Telemetry.setCompression(AUTO,2000);
  ok=ok && Telemetry.setKeyframeInterval(16);
#endif
  if (!ok) digitalWrite(LED_BUILTIN,HIGH);
}
void loop() {
  if (!Telemetry.poll()) digitalWrite(LED_BUILTIN,HIGH);
  if (!clock10Hz.due(millis())) return;
  float c=26.0f+0.05f*((seq-1)%16);
  Telemetry.print("SECEP,");
  Telemetry.print(seq++);
  Telemetry.print(",TEMP,");
  if (!Telemetry.println(c,2)) digitalWrite(LED_BUILTIN,HIGH);
}
