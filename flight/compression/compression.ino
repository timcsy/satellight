// Uno simulation. Timer1 at CPU/8 measures a complete 16-sample block.
// Emit the actual bytes outside the timed section for independent verification.
#include <TemperatureBatch.h>
using namespace SatellightText;

struct Capture {
  uint8_t data[180];
  uint8_t size=0;
  size_t write(const uint8_t *p,size_t n) {
    if (n>sizeof data) return 0;
    memcpy(data,p,n);
    size=n;
    return n;
  }
} capture;
int16_t samples[16];
uint16_t times[16];

void setup() {
  Serial.begin(115200);
  TCCR1A=0;
  TCCR1B=2;
  const Packing modes[]={Packing::Legacy,Packing::First,Packing::Second,Packing::Auto};
  for (uint8_t scenario=0;scenario<6;++scenario) {
    uint16_t rnd=123;
    for (int i=0;i<16;++i) {
      rnd=uint16_t(uint32_t(rnd)*25173+13849);
      times[i]=100*i+(scenario==4 ? i%3 : 0);
      samples[i]=scenario==0 ? 2600 :
                 scenario==1 ? 2600+5*i :
                 scenario==2 ? 2600+i*i :
                 scenario==3 ? 2600+int(rnd%7)-3 :
                 scenario==4 ? 2600+5*i :
                 int16_t(rnd);
    }
    for (uint8_t m=0;m<4;++m) {
      uint32_t seq=1;
      TemperatureBatch<16> batch(18,1,seq,2000);
      batch.setPacking(modes[m]);
      capture.size=0;
      Serial.flush();
      noInterrupts();
      TCNT1=0;
      for (uint8_t j=0;j<16;++j) batch.add(capture,times[j],samples[j]);
      uint16_t ticks=TCNT1;
      interrupts();
      Serial.print("BLOCK "); Serial.print(scenario); Serial.print(' ');
      Serial.print(m); Serial.print(' '); Serial.print(ticks); Serial.print(' ');
      for (uint8_t j=0;j<capture.size;++j) {
        if(capture.data[j]<16) Serial.write('0');
        Serial.print(capture.data[j],HEX);
      }
      Serial.println(" END");
    }
  }
  Serial.println("FINISHED");
  Serial.flush();
}
void loop(){}
