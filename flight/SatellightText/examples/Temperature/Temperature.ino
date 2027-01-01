#include <SatellightText.h>

// USB demonstration only. Try changing the sequence, value, or header.
void setup() {
  Serial.begin(115200);
}
void loop() {
  static uint32_t seq = 1;
  char line[64];
  int n = snprintf(line, sizeof line, "SECEP,%lu,TEMP,26.31", (unsigned long)seq++);
  SatellightText::Frame frame;
  if (n > 0 && n < (int)sizeof line) {
    Serial.println(line);
    if (SatellightText::unitJ(line, 18, 1, millis(), frame)) {
      for (uint8_t b : frame.bytes) {
        if (b < 16) Serial.print('0');
        Serial.print(b, HEX);
        Serial.print(' ');
      }
      Serial.println();
      // On a separate configured binary link, check frame.sendTo(RF_UART).
    } else Serial.println("FORMAT ERROR");
  }
  delay(1000);
}
