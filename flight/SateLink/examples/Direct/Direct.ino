#include <SatellightText.h>
#ifndef BINARY_MODE
#define BINARY_MODE 0
#endif
static_assert(BINARY_MODE == 0 || BINARY_MODE == 1, "Use 0 or 1");
uint32_t seq = 1;
void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}
void loop() {
  int16_t centiC = 2631;  // Simulated sensor reading in hundredths of a degree
  bool valid = seq % 4 != 0;
  bool ok = SatellightText::sendTemperature<BINARY_MODE>(
      Serial, seq++, centiC, valid, millis());
  digitalWrite(LED_BUILTIN, ok ? LOW : HIGH);
  delay(1000);
}
