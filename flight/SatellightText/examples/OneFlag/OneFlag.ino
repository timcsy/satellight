#include <SatellightText.h>

// 0 = original text, 1 = Satellight v1. Rebuild after changing this line.
#ifndef BINARY_MODE
#define BINARY_MODE 0
#endif
static_assert(BINARY_MODE == 0 || BINARY_MODE == 1, "Use 0 or 1");

// USB only. Never print debugging messages into a binary data stream.
#if BINARY_MODE
SatellightText::Link downlink(Serial, true, SatellightText::UnitJ);
#else
auto &downlink = Serial;
#endif
uint32_t seq = 1;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  // Simulated measurement. Try sending NA, changing TEMP, or skipping a sequence.
  const bool valid = seq % 4 != 0;
  const float c = 26.31f;
  downlink.print("SECEP,");
  downlink.print(seq++);
  downlink.print(",TEMP,");
  if (valid) downlink.println(c, 2);
  else downlink.println("NA");
#if BINARY_MODE
  digitalWrite(LED_BUILTIN, downlink.status() == SatellightText::Sent ? LOW : HIGH);
#endif
  delay(1000);
}
