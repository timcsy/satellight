#include <SateLink.h>
#ifndef BINARY_MODE
#define BINARY_MODE 0
#endif
uint32_t sequence = 1;
SateLink::Every readSensor(50);  // 20 Hz simulated input

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  bool ok = Telemetry.begin(Serial, BINARY_MODE);
  ok = ok && Telemetry.setSampleRate(10);  // up to 10 Hz output
#if BINARY_MODE
  ok = ok && Telemetry.setCompression(DELTA);
  ok = ok && Telemetry.setKeyframeInterval(5);
#endif
  if (!ok) digitalWrite(LED_BUILTIN, HIGH);
}
void loop() {
  if (!Telemetry.poll()) digitalWrite(LED_BUILTIN, HIGH);
  uint32_t now = millis();
  if (!readSensor.due(now)) return;
  float c = 26.0f + (now / 50 % 50) / 100.0f;
  if (!Telemetry.printf("SECEP,%lu,TEMP,%.2f", sequence++, c))
    digitalWrite(LED_BUILTIN, HIGH);
}
