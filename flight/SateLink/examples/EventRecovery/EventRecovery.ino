// Arduino Mega 2560. SD CS 10, Serial1 radio. Synthetic flight only.
#include <SD.h>
#include <SateLink.h>
using namespace SateLink;
File file;
RawLog<File> raw(file,1);
File journal;
// Set true only with station feedback enabled on a duplex link.
#ifndef SATELINK_PROGRESSIVE
#define SATELINK_PROGRESSIVE 0
#endif
#ifndef SATELINK_LAYERED
#define SATELINK_LAYERED 0
#endif
#ifndef SATELINK_SLIDING
#define SATELINK_SLIDING 0
#endif
#ifndef SATELINK_FOUNTAIN
#define SATELINK_FOUNTAIN 0
#endif
#if SATELINK_PROGRESSIVE
ProgressiveFountain encoder;
#elif SATELINK_LAYERED
LayeredFountain encoder;
#elif SATELINK_SLIDING
SlidingFountain encoder;
#elif SATELINK_FOUNTAIN
Fountain encoder;
#endif
#ifndef SATELINK_ARQ
#define SATELINK_ARQ 0
#endif
#ifndef SATELINK_ADAPTIVE
#define SATELINK_ADAPTIVE 0
#endif
#ifndef SATELINK_HYBRID
#define SATELINK_HYBRID 0
#endif
const bool selectiveRepeat=SATELINK_ARQ || SATELINK_HYBRID || SATELINK_ADAPTIVE || SATELINK_FOUNTAIN || SATELINK_SLIDING || SATELINK_LAYERED || SATELINK_PROGRESSIVE;
const bool duplex=selectiveRepeat; // set true independently for E7-only feedback
RecoveryLink<File> linkOut(journal,1,384,2048,duplex);
FlightState state;
uint32_t batchSeq=0, synced=0;
SensorStream<GPS,4> gps(32,1,batchSeq,1,AUTO,4000);
SensorStream<Altitude> alt(33,1,batchSeq,5);
SensorStream<Pressure> baro(17,1,batchSeq,4);
SensorStream<Acceleration> acc(48,1,batchSeq,50);
SensorStream<Gyroscope> gyro(48,1,batchSeq,25);
void haltLog(){
  digitalWrite(LED_BUILTIN,HIGH);
  for(;;){}
}
void setup(){
  linkOut.selective=duplex && selectiveRepeat;
#if SATELINK_PROGRESSIVE
  linkOut.enableProgressive(encoder);
#elif SATELINK_LAYERED
  linkOut.enableLayered(encoder);
#elif SATELINK_SLIDING
  linkOut.enableSliding(encoder);
#elif SATELINK_FOUNTAIN
  linkOut.enableFountain(encoder);
#else
  if(SATELINK_ADAPTIVE) linkOut.enableAdaptive();
  else if(SATELINK_HYBRID) linkOut.enableHybrid(384,32);
#endif
  pinMode(LED_BUILTIN,OUTPUT);
  Serial1.begin(115200);
  if(!SD.begin(10) || SD.exists("RAW.BIN") || SD.exists("EVENT.BIN")) haltLog();
  file=SD.open("RAW.BIN",FILE_WRITE);
  journal=SD.open("EVENT.BIN",FILE_WRITE);
  if(!file || !journal) haltLog();
}
template<class T,uint8_t N>
void capture(SensorStream<T,N> &stream,uint8_t id,uint32_t t,T sample){
  if(stream.due(t) && (!raw.record(id,t,sample) || !stream.add(linkOut,t,sample))) haltLog();
  if(!stream.poll(linkOut,t)) haltLog();
}
void loop(){
  uint32_t t=millis();
  int32_t cm=1500L+(t<60000UL ? t/2 : t<120000UL ? (120000UL-t)/2 : 0);
  state.observe(cm,t);
  if(duplex) while(Serial1.available()) linkOut.feedback(Serial1.read(),t);
  linkOut.tick(t,state);
  if(!linkOut.good()) digitalWrite(LED_BUILTIN,HIGH);
  capture(gps,32,t,GPS{1800000000UL+t/1000,230000000,1200000000,cm,1,12,86});
  capture(alt,33,t,Altitude{cm});
  capture(baro,17,t,Pressure{101325UL-uint32_t(cm)/8});
  capture(acc,48,t,Acceleration{0,0,16384});
  capture(gyro,48,t,Gyroscope{0,0,250});
  if(t-synced>=1000) { file.flush(); journal.flush(); synced=t; if(file.getWriteError()) haltLog(); }
  linkOut.send(Serial1);
}
