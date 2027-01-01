#include <FastPrint.h>
#include <TemperatureBatch.h>
#ifndef BINARY_MODE
#define BINARY_MODE 0
#endif
using namespace SatellightText;

// Student exercise 1: decide which observations to keep in both modes.
bool keepSample(uint32_t tick, int16_t centiC) {
  return tick % 2 == 0 || centiC >= 3000;
}

// Student exercise 2: choose an absolute restart on sudden changes.
bool restart(int16_t last, int16_t current) {
  int32_t change = int32_t(current) - last;
  return change > 80 || change < -80;
}

// Student exercise 3: define the delta. Return 128 to request absolute values.
// The library checks reversibility before putting a delta on the wire.
struct MyDifference {
  int32_t operator()(int16_t previous, int16_t current) const {
    return int32_t(current) - previous;
  }
};

#if BINARY_MODE
struct MyPolicy {
  uint32_t nextFrame = 1;
  TemperatureBatch<5,MyDifference> batch{18, 1, nextFrame, 450};
  int16_t last = 0;

  template<class Port> Status submit(Port &port,const Reading &s) {
    if (batch.pending() && restart(last,s.centiC) && !batch.flush(port))
      return ShortWrite;
    last = s.centiC;
    if (!batch.add(port,s.ms,s.centiC,s.valid)) return ShortWrite;
    return batch.pending() ? Buffered : Sent;
  }
};
FastPrint<decltype(Serial),MyPolicy> downlink(Serial);
#else
auto &downlink=Serial;
#endif

Every sampleClock(50);
uint32_t tick=0;
uint32_t sequence=1;
void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN,OUTPUT);
}
void loop() {
  uint32_t now=millis();
#if BINARY_MODE
  if (!downlink.policy.batch.poll(Serial,now)) digitalWrite(LED_BUILTIN,HIGH);
#endif
  if (!sampleClock.due(now)) return;
  ++tick;
  int16_t raw = tick%40==0 ? 3100 : 2600+tick%40;
  if (!keepSample(tick,raw)) return;
  downlink.print("SECEP,");
  downlink.print(sequence++);
  downlink.print(",TEMP,");
  downlink.println(raw/100.0f,2);
#if BINARY_MODE
  if (downlink.errors()) digitalWrite(LED_BUILTIN,HIGH);
#endif
}
