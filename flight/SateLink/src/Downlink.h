#pragma once
#include "SensorStream.h"

namespace SateLink {
// Independent raw sequence. A failed append latches until the log is replaced.
template<class File> class RawLog {
  File &file_;
  uint32_t flight_, seq_=0;
  bool failed_=false;
 public:
  RawLog(File &file,uint32_t flight):file_(file),flight_(flight){}
  bool good() const { return !failed_; }
  uint32_t count() const { return seq_; }
  size_t write(const uint8_t *p,size_t n) {
    if(failed_ || file_.write(p,n)!=n) { failed_=true; return 0; }
    return n;
  }
  template<class T> bool record(uint8_t id,uint32_t t,const T &sample,uint8_t flags=1) {
    SensorStream<T,2> single(id,flight_,seq_,1,OFF);
    return single.add(*this,t,sample,flags) && single.flush(*this);
  }
  // Accept an already validated v1 frame for legacy channels.
  bool legacy(const uint8_t *p,size_t n) {
    if(n<21 || n>1045 || p[0]!='S' || p[1]!='L' || p[2]!=1 ||
       n!=21UL+p[17]+256UL*p[18]) { failed_=true; return false; }
    if(write(p,n)!=n) return false;
    return true; // preserve original frame; use a separate file for legacy
  }
};

enum Phase { Ground, Ascent, Descent, Recovery };
enum Event { Quiet, Burst, Chute, Impact };
struct FlightState {
  Phase phase=Ground;
  Event event=Quiet;
  uint32_t since=0,duration=0;
  int32_t base=0,peak=0;
  bool initialized=false;
  void trigger(Event e,uint32_t now,uint32_t ms=15000) {
    event=e; since=now; duration=ms;
  }
  Event active(uint32_t now) const {
    return now-since<duration ? event : Quiet;
  }
  // Teaching thresholds, relative to launch. Supply only trusted MSL fixes.
  void observe(int32_t cm,uint32_t now) {
    if(!initialized) { base=peak=cm; initialized=true; }
    if(cm>peak) peak=cm;
    if(phase==Ground && int64_t(cm)-base>=2000) phase=Ascent;
    if(phase==Ascent && int64_t(peak)-cm>=2000) {
      phase=Descent; trigger(Burst,now);
    } else if(phase==Descent && int64_t(cm)-base<=1000) phase=Recovery;
  }
};

enum Traffic { Other, Fix, Height, Barometer, Accel, Gyro, Health, Thermal, Power, Attitude, Light, Humidity, LegacyMotion };
inline Traffic traffic(const uint8_t *p,size_t n) {
  switch(p[3]) {
    case 0xe4: return n>=24 && p[19]>=1 && p[19]<=5 ? Traffic(p[19]) : Other;
    case 1: case 126:return Health;
    case 32:return Fix;
    case 33:return Humidity;
    case 34:return Barometer;
    case 35:case 226:case 227:return Thermal;
    case 48:return LegacyMotion;
    case 49:return Attitude;
    case 64:return Power;
    case 16:return Light;
    default:return Other;
  }
}
inline uint8_t priority(Traffic c,Phase phase,Event event) {
  const bool motion=c==Accel || c==Gyro || c==Attitude || c==LegacyMotion;
  if(c==Health || c==Fix) return 28;
  // Prefer high-rate raw axes to redundant motion products during transitions.
  if(event!=Quiet && (c==Accel || c==Gyro)) return 25;
  if(event!=Quiet && motion) return 11;
  if(event==Impact && c==Power) return 10;
  if(phase==Recovery) return c==Power ? 10 : c==Height ? 7 : 1;
  if(phase==Ground) return c==Power || c==Barometer ? 8 : 3;
  if(phase==Descent) return c==Height ? 9 : motion ? 7 : c==Barometer ? 6 : 2;
  if(c==Height || c==Barometer) return 9;
  if(c==Thermal || c==Humidity) return 7;
  return motion ? 2 : 4;
}

// One link per flight. Call tick before enqueue, then send until it returns false.
template<uint8_t Slots,uint16_t MaxBytes> class Downlink {
  static_assert(Slots>0 && MaxBytes>=24 && MaxBytes<=1045,"invalid queue");
  struct Slot {
    uint8_t b[MaxBytes];
    uint32_t at;
    uint16_t len;
    Traffic channel;
    uint8_t rank;
  } slots_[Slots];
  uint8_t order_[Slots], used_=0;
  uint32_t last_=0,credit_=0,seq_=0;
  bool started_=false;
  Phase phase_=Ground;
  Event event_=Quiet;
  uint8_t removeAt(uint8_t i) {
    uint8_t id=order_[i];
    --used_;
    for(;i<used_;++i) order_[i]=order_[i+1];
    return id;
  }
  uint16_t score(const Slot &s) const {
    return s.rank*100u+(last_-s.at)/2;
  }
 public:
  uint16_t bytesPerSecond,ttl;
  const bool adaptive;
  uint32_t omitted=0,expired=0,oversized=0,errors=0;
  Downlink(uint16_t rate,uint16_t maxAge=2500,bool adapt=true)
    :bytesPerSecond(rate),ttl(maxAge),adaptive(adapt) {
    for(uint8_t i=0;i<Slots;++i) order_[i]=i;
  }
  uint8_t pending() const { return used_; }
  void tick(uint32_t now,const FlightState &state) {
    uint32_t elapsed=started_ ? now-last_ : 0;
    started_=true; last_=now; phase_=state.phase; event_=state.active(now);
    const uint32_t cap=MaxBytes*1000UL;
    if(!bytesPerSecond) credit_=0;
    else if(elapsed>cap/bytesPerSecond) credit_=cap;
    else { credit_+=elapsed*bytesPerSecond; if(credit_>cap) credit_=cap; }
    while(used_ && now-slots_[order_[0]].at>=ttl) {
      uint8_t id=removeAt(0); order_[used_]=id; ++expired;
    }
  }
  // Success means accepted for scheduling. Deliberate omissions never stall acquisition.
  size_t write(const uint8_t *p,size_t n) {
    if(!started_ || n<21 || p[0]!='S' || p[1]!='L' || p[2]!=1 ||
       n!=21UL+p[17]+256UL*p[18]) return 0;
    if(n>MaxBytes) { ++oversized; return n; }
    Traffic c=traffic(p,n);
    uint8_t rank=adaptive ? priority(c,phase_,event_) : 0;
    if(used_==Slots) {
      ++omitted;
      if(!adaptive) return n;
      uint8_t victim=0;
      for(uint8_t i=1;i<used_;++i)
        if(score(slots_[order_[i]])<score(slots_[order_[victim]])) victim=i;
      if(score(slots_[order_[victim]])>rank*100u) return n;
      uint8_t id=removeAt(victim); order_[used_]=id;
    }
    Slot &s=slots_[order_[used_++]];
    memcpy(s.b,p,n); s.at=last_; s.len=n; s.channel=c; s.rank=rank;
    return n;
  }
  template<class Port> bool send(Port &radio,uint16_t capacity=65535) {
    if(!used_) return false;
    uint8_t best=0;
    if(adaptive) {
      uint16_t seen=0;
      for(uint8_t i=0;i<used_;++i) {
        const Slot &s=slots_[order_[i]];
        uint16_t bit=uint16_t(1)<<s.channel;
        if(seen&bit) continue; // preserve time order within each channel
        seen|=bit;
        if(score(s)>score(slots_[order_[best]])) best=i;
      }
    }
    Slot &s=slots_[order_[best]];
    if(s.len>capacity || credit_<s.len*1000UL) return false;
    credit_-=s.len*1000UL;
    SatellightText::detail::put(s.b+9,seq_++,4);
    SatellightText::detail::seal(s.b,s.len-2);
    uint8_t id=removeAt(best); order_[used_]=id;
    if(radio.write(s.b,s.len)!=s.len) { ++errors; return false; }
    return true;
  }
};
}
