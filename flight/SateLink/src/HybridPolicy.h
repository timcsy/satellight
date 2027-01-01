#pragma once
#include <stdint.h>
namespace SateLink {
// Opt-in. Rates are bytes per second. Loss is an estimate of the delivery
// deficit, including congestion. A delayed report is not an RF measurement.
struct HybridPolicy {
  bool enabled=false, fallback=false, started=false;
  bool waiting=false,ackStall=false;
  uint32_t lastAck=0;
  uint16_t safeRate=384, gpsRate=32;
  uint32_t last=0, sent=0, switches=0, recoveries=0;
  uint8_t positive=0, deficit=10;
  uint8_t groupSize() const {
    if(!enabled) return 6;
    if(fallback) return 12;
    return deficit>=30 ? 6 : deficit>=18 ? 10 : 12;
  }
  uint16_t retryMs() const {
    return !enabled ? 1800 : deficit>=24 ? 1100 : deficit>=12 ? 1600 : 2200;
  }
  uint8_t retryLimit() const {return deficit>=24 ? 10 : deficit>=12 ? 7 : 4;}
  void acknowledge(uint32_t now){
    lastAck=now;
    ackStall=false;
  }
  void watch(uint32_t now,bool outstanding){
    if(!enabled)return;
    if(outstanding && !waiting)lastAck=now;
    waiting=outstanding;
    if(waiting && !fallback && now-lastAck>12000){
      fallback=true;ackStall=true;positive=0;++switches;
    }
  }
  void report(uint32_t now,uint16_t goodput){
    if(!enabled)return;
    if(!goodput){positive=0;return;}
    uint32_t dt=now-last;
    if(dt>5000)positive=0;
    if(dt>=1000 && dt<=5000 && sent){
      uint32_t delivered=uint32_t(goodput)*dt/1000;
      uint8_t gap=delivered>=sent ? 0 : 100-100UL*delivered/sent;
      deficit=(2*deficit+gap+1)/3;
    }
    last=now;sent=0;
    if(positive<2) ++positive;
    if(fallback && !ackStall && positive>=2){fallback=false;++recoveries;}
  }
  void poll(uint32_t now){
    if(!started){last=now;started=true;}
    if(enabled && !fallback && now-last>5000){
      fallback=true;positive=0;sent=0;++switches;
    }
  }
};
}
