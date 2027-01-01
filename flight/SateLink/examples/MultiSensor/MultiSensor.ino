#include <SateLink.h>
// Synthetic samples only. Use the same sequence counter across all streams.
uint32_t seq=0;
SateLink::SensorStream<SateLink::GPS,4> gps(32,1,seq,1,AUTO,4000);
SateLink::SensorStream<SateLink::Altitude> alt(33,1,seq,5,DELTA_OF_DELTA);
SateLink::SensorStream<SateLink::Pressure> baro(17,1,seq,4,PACKED_DELTA);
SateLink::SensorStream<SateLink::Acceleration> acc(48,1,seq,50,AUTO);
SateLink::SensorStream<SateLink::Gyroscope> gyro(48,1,seq,25,AUTO);
void setup(){ Serial.begin(115200); }
void loop(){
  uint32_t t=millis();
  if(gps.due(t)) gps.add(Serial,t,{1800000000UL+t/1000,230000000,1200000000,1500,1,12,86});
  if(alt.due(t)) alt.add(Serial,t,{1500});
  if(baro.due(t)) baro.add(Serial,t,{101325});
  if(acc.due(t)) acc.add(Serial,t,{0,0,16384});
  if(gyro.due(t)) gyro.add(Serial,t,{0,0,250});
  gps.poll(Serial,t); alt.poll(Serial,t); baro.poll(Serial,t);
  acc.poll(Serial,t); gyro.poll(Serial,t);
}
