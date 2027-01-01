#include <SateLink.h>

// USB simulation. Set to 1 and upload again for binary output.
#ifndef BINARY_MODE
#define BINARY_MODE 0
#endif

uint32_t seq = 1;

void setup() {
  Serial.begin(115200);
  Telemetry.begin(Serial, BINARY_MODE);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  float temperature = 26.31f;
  Telemetry.print("SECEP,");
  Telemetry.print(seq++);
  Telemetry.print(",TEMP,");
  Telemetry.println(temperature, 2);
  digitalWrite(LED_BUILTIN, Telemetry.errors() ? HIGH : LOW);
  delay(1000);
}
