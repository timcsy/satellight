#include <SensorStream.h>
using namespace SateLink;
struct Sink {
  uint32_t bytes=0;
  uint16_t counts[5]={};
  volatile uint8_t crc=0;
  size_t write(const uint8_t *p,size_t n) {
    bytes+=n;
    counts[p[19]-1]+=p[21];
    crc^=p[n-1];
    return n;
  }
};
void run(Compression mode){
  Sink sink;
  uint32_t seq=0;
  SensorStream<GPS,4> gps(32,1,seq,1,mode,4000);
  SensorStream<Altitude> alt(33,1,seq,5,mode);
  SensorStream<Pressure> bar(17,1,seq,4,mode);
  SensorStream<Acceleration> acc(48,1,seq,50,mode);
  SensorStream<Gyroscope> gyro(48,1,seq,25,mode);
  Serial.flush();
  uint32_t begin=micros();
  for(uint16_t i=0;i<4000;i+=10){
    uint32_t t=0xfffffc00UL+i;
    int16_t x=i%17;
    if(gps.due(t)) gps.add(sink,t,{1800000000UL+i/1000,230000000L+i,1200000000L-i,1500L+i,1,12,86});
    if(alt.due(t)) alt.add(sink,t,{1500L+i});
    if(bar.due(t)) bar.add(sink,t,{101325UL-i});
    if(acc.due(t)) acc.add(sink,t,{x,int16_t(-x),16384});
    if(gyro.due(t)) gyro.add(sink,t,{0,x,250});
    gps.poll(sink,t); alt.poll(sink,t); bar.poll(sink,t);
    acc.poll(sink,t); gyro.poll(sink,t);
  }
  gps.flush(sink);alt.flush(sink);bar.flush(sink);acc.flush(sink);gyro.flush(sink);
  uint32_t elapsed=micros()-begin;
  Serial.print("E4 "); Serial.print(int(mode));Serial.print(' ');
  Serial.print(elapsed);Serial.print(' ');Serial.print(sink.bytes);
  for(uint8_t k=0;k<5;++k){ Serial.print(' ');Serial.print(sink.counts[k]); }
  Serial.println(" END");
}
void setup(){ Serial.begin(115200); run(OFF); run(AUTO); }
void loop(){}
