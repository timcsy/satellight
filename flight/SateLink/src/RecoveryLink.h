#pragma once
#include "Downlink.h"

namespace SateLink {
namespace recovery {
inline uint32_t get(const uint8_t *p,uint8_t n=4){
  uint32_t v=0;
  while(n) v=(v<<8)|p[--n];
  return v;
}
inline bool valid(const uint8_t *b,uint16_t n){
  if(n<21 || b[0]!='S'|| b[1]!='L'|| b[2]!=1 || get(b+17,2)!=uint32_t(n-21)) return false;
  uint16_t crc=65535;
  for(uint16_t i=2;i<n-2;++i)
    crc=SatellightText::detail::crcBits(crc^(uint16_t(b[i])<<8));
  return crc==get(b+n-2,2);
}
}

// Optional return channel. A valid report contains received bytes/sec, not a
// configured link speed. Missing reports leave a low-rate probe running.
struct RateEstimate {
  uint16_t rate, ceiling, resume, recent[4]={};
  uint8_t reports=0;
  bool initialized=false;
  uint32_t last=0,reportSeq=0;
  bool automatic, seen=false, online=true;
  uint8_t buf[23],used=0;
  RateEstimate(uint16_t start,uint16_t limit,bool enabled)
    :rate(start),ceiling(limit<96 ? 96 : limit),resume(start),automatic(enabled){}
  void update(uint32_t now,uint16_t received) {
    if(!automatic) return;
    last=now; initialized=true;
    if(!received) { if(online) resume=rate; online=false;rate=96;return; }
    // Avoid interpreting a single erasure burst as a capacity change.
    recent[reports%4]=received;
    uint32_t peak=received;
    for(uint8_t i=0;i<4;++i) if(recent[i]>peak) peak=recent[i];
    uint32_t target=peak;
    if(!online) target=resume;
    else if(++reports%5==0 || (received*100UL>=rate*99UL && peak<=uint32_t(rate)+16)){
      target=rate*3UL/2+12;
      if(target>peak*3/2+32) target=peak*3/2+32;
    } else if(target<rate*92UL/100 && peak*2>rate) {
      target=rate*92UL/100;
    }
    if(target>ceiling) target=ceiling;
    if(target<96) target=96;
    rate=uint16_t((rate+3*target)/4);
    online=true;
  }
  void poll(uint32_t now) {
    if(!initialized){initialized=true;last=now;}
    if(automatic && now-last>5000) {
      if(online) resume=rate;
      online=false; rate=96; seen=false;memset(recent,0,sizeof recent);
    }
  }
  bool feed(uint8_t byte,uint32_t now,uint32_t flight) {
    if(!used && byte!='S') return false;
    buf[used++]=byte;
    if(used<23) return false;
    if(!recovery::valid(buf,23) || buf[3]!=0xe7 || buf[4]!=1 || recovery::get(buf+5)!=flight){
      memmove(buf,buf+1,22);used=22;return false;
    }
    used=0;
    uint32_t seq=recovery::get(buf+9);
    if(seen && (seq==reportSeq || seq-reportSeq>=0x80000000UL)) return false;
    seen=true; reportSeq=seq;
    update(now,recovery::get(buf+19,2));return true;
  }
};

// File must be empty, readable, appendable and seekable. RAW.BIN remains
// independent. Only E4 batches are indexed here, before queue admission.
template<class File,uint8_t Slots=12> class RecoveryLink {
  File &store_;
  Downlink<Slots,128> live_;
  uint32_t flight_,now_=0,credit_=0,wireSeq_=0,records_=0;
  struct Window { uint32_t first,start,end; };
  Window windows_[6];
  uint8_t count_=0;
  bool second_=false;
  uint32_t cursor_=0,lastEvent_=0;
  bool triggered_=false,loaded_=false;
  uint8_t historical_[128],copy_[128],parity_[150]={};
  uint8_t historyLen_=0,copyLen_=0,group_=0,longest_=0;
  uint32_t copyAt_=0;
  uint8_t turn_=0;
  bool bad_=false;
  void advance(){
    if(!second_ && repeatMotion && estimate.rate>=480){
      second_=true;
    } else {
      second_=false;
      --count_;memmove(windows_,windows_+1,count_*sizeof(Window));
    }
    cursor_=0;
  }
  void load(){
    if(!count_ || loaded_ || bad_ || !estimate.online) return;
    Window &w=windows_[0];
    if(now_-w.start<25000UL) return;
    if(cursor_<w.first) cursor_=w.first;
    if(cursor_>=records_){
      advance();return;
    }
    if(!store_.seek(cursor_*128UL) || store_.read(historical_,128)!=128 ||
        !store_.seek(records_*128UL)) {bad_=true;return;}
    ++cursor_;
    uint32_t n=recovery::get(historical_+17,2)+21;
    if(n>128 || !recovery::valid(historical_,n)) {bad_=true;return;}
    uint32_t stamp=recovery::get(historical_+13);
    if(stamp-w.start<=w.end-w.start){
      if(second_ && historical_[19]!=4 && historical_[19]!=5) return;
      historyLen_=n;loaded_=true;
    }
    else if(stamp-w.end<0x80000000UL){
      advance();
    }
  }
  template<class Port> bool emit(Port &radio,uint8_t *b,uint8_t n,bool check=false){
    using namespace SatellightText::detail;
    put(b+9,wireSeq_++,4);seal(b,n-2);
    credit_-=uint32_t(n)*1000;
    if(!check && fec) {
      for(uint8_t i=0;i<n;++i) parity_[i]^=b[i];
      if(n>longest_) longest_=n;
      ++group_;
    }
    if(radio.write(b,n)!=n){++errors;return false;}
    return true;
  }
  template<class Port> bool extra(Port &radio,uint8_t kind,uint8_t tag,const uint8_t *p,uint8_t n){
    using namespace SatellightText::detail;
    uint8_t b[172]={'S','L',1,kind,1};
    put(b+5,flight_,4);put(b+13,now_,4);put(b+17,n+1,2);
    b[19]=tag; memcpy(b+20,p,n);
    return emit(radio,b,n+22,kind==0xe6);
  }
  template<class Port> struct Sender {
    RecoveryLink &self;
    Port &port;
    size_t write(uint8_t *b,size_t n) {
      Traffic c=traffic(b,n);
      bool ok=self.emit(port,b,n);
      if(self.redundancy && (c==Fix || (c==Health && self.now_-self.copyAt_>=2000)) && (!self.copyLen_ || c==Fix)){
        memcpy(self.copy_,b,n);self.copyLen_=n;self.copyAt_=self.now_;
      }
      ++self.turn_;
      return ok ? n : 0;
    }
  };
 public:
  RateEstimate estimate;
  bool fec=true,redundancy=true,replay=true,repeatMotion=true;
  uint32_t errors=0,skippedEvents=0;
  RecoveryLink(File &store,uint32_t flight,uint16_t start=384,uint16_t limit=2048,bool automatic=false)
    :store_(store),live_(65535),flight_(flight),estimate(start,limit,automatic){}
  bool good() const {return !bad_;}
  void mark(uint32_t now){
    if(count_==6){++skippedEvents;return;}
    // Five seconds before, fifteen after, plus four for a closing GPS batch.
    windows_[count_++]={records_>256 ? records_-256 : 0,now-5000,now+19000};
  }
  void tick(uint32_t now,const FlightState &state){
    estimate.poll(now);
    uint32_t dt=now-now_;now_=now;
    if(dt>2000)dt=2000;
    credit_+=dt*estimate.rate;
    if(credit_>172000UL) credit_=172000UL;
    if(replay && state.active(now)!=Quiet && (!triggered_ || state.since!=lastEvent_)){
      mark(state.since);lastEvent_=state.since;triggered_=true;
    }
    live_.tick(now,state);
    if(replay)load();
  }
  size_t write(const uint8_t *p,size_t n){
    if(n<21 || n>128 || recovery::get(p+5)!=flight_)return 0;
    if(replay && p[3]==0xe4 && !bad_){
      uint8_t padded[128]={};
      memcpy(padded,p,n);
      if(records_>=33554431UL || store_.write(padded,128)!=128) bad_=true;
      else ++records_;
    }
    return live_.write(p,n);
  }
  template<class Port> bool send(Port &radio){
    uint16_t room=credit_/1000;
    if(group_==6){
      if(room<longest_+22)return false;
      bool ok=extra(radio,0xe6,group_,parity_,longest_);
      memset(parity_,0,sizeof parity_);group_=longest_=0;
      return ok;
    }
    bool back=loaded_ && replay && estimate.online;
    bool spare=copyLen_ && redundancy && estimate.online && now_-copyAt_>=350;
    if(spare && (!back || turn_%4!=3) && (turn_>=2 || !live_.pending())){
      if(room<copyLen_+22)return false;
      uint8_t n=copyLen_;copyLen_=0;
      return extra(radio,0xe5,1,copy_,n);
    }
    if(back && (turn_>=3 || !live_.pending())){
      if(room<historyLen_+22)return false;
      turn_=0;loaded_=false;
      return extra(radio,0xe5,2,historical_,historyLen_);
    }
    Sender<Port> sender={*this,radio};
    return live_.send(sender,room);
  }
};
}
