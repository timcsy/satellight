#pragma once
#include "PackedTemperature.h"

namespace SateLink {
enum Compression { OFF, DELTA, PACKED_DELTA, DELTA_OF_DELTA, AUTO };
struct GPS {
  uint32_t utc;
  int32_t latE7, lonE7, mslCm;
  uint8_t fix, satellites;
  uint16_t hdopCenti;
  enum { code=1, fields=7 };
  static uint8_t width(uint8_t i) { return i<4 ? 32 : i==6 ? 16 : 8; }
  uint32_t get(uint8_t i) const {
    switch(i) {
      case 0:return utc;
      case 1:return latE7;
      case 2:return lonE7;
      case 3:return mslCm;
      case 4:return fix;
      case 5:return satellites;
      default:return hdopCenti;
    }
  }
};
struct Altitude {
  int32_t mslCm;
  enum { code=2, fields=1 };
  static uint8_t width(uint8_t) { return 32; }
  uint32_t get(uint8_t) const { return mslCm; }
};
struct Pressure {
  uint32_t pa;
  enum { code=3, fields=1 };
  static uint8_t width(uint8_t) { return 32; }
  uint32_t get(uint8_t) const { return pa; }
};
template<uint8_t K> struct Axes {
  int16_t x,y,z;
  enum { code=K, fields=3 };
  static uint8_t width(uint8_t) { return 16; }
  uint32_t get(uint8_t i) const { return i==0 ? x : i==1 ? y : z; }
};
using Acceleration=Axes<4>;
using Gyroscope=Axes<5>;

namespace columns {
// Unsigned modular arithmetic handles sign changes and full-range jumps.
inline uint32_t zig(uint32_t d) { return (d<<1) ^ (0u-(d>>31)); }
struct Bits {
  uint8_t *p, used;
  void put(uint32_t v,uint8_t n) {
    while(n) {
      if(!used) *p=0;
      uint8_t take=n<8-used ? n : 8-used;
      *p |= uint8_t(v<<used);
      v>>=take;
      n-=take;
      used+=take;
      if(used==8) { ++p; used=0; }
    }
  }
  void align() { if(used) { ++p; used=0; } }
};
}

// Call due() before acquisition. add() always preserves a submitted sample.
template<class T,uint8_t N=8> class SensorStream {
  static_assert(N>=2 && N<=24,"E4 block size 2..24");
  T rows_[N];
  uint16_t offset_[N];
  uint32_t &seq_;
  uint32_t flight_, first_=0, start_=0;
  uint16_t hz_, latency_, phase_=0;
  uint8_t id_, n_=0, flags_=0;
  Compression policy_;
  bool started_=false;

  uint32_t value(uint8_t c,uint8_t i) const {
    return c ? rows_[i].get(c-1) : offset_[i];
  }
  void column(columns::Bits &out,uint8_t c) const {
    uint8_t bits=c ? T::width(c-1) : 16;
    uint8_t mode=0,w=bits;
    if(policy_!=OFF && n_>1) {
      uint32_t mask=0,mask2=0,prev=0,last=value(c,0);
      for(uint8_t i=1;i<n_;++i) {
        uint32_t x=value(c,i),d=x-last;
        mask|=columns::zig(d);
        if(i>1) mask2|=columns::zig(d-prev);
        prev=d; last=x;
      }
      uint8_t a=SatellightText::packed::width(mask);
      uint8_t b=SatellightText::packed::width(mask2);
      uint16_t cost=bits*n_;
      if((policy_!=DELTA_OF_DELTA || n_<3) && a<bits) {
        mode=1; w=a; cost=bits+a*(n_-1);
      }
      if(n_>=3 && (policy_==AUTO || policy_==DELTA_OF_DELTA)
         && 2*bits+b*(n_-2)<cost) { mode=2; w=b; }
    }
    *out.p++=uint8_t((mode<<6)|w);
    if(!mode) {
      for(uint8_t i=0;i<n_;++i) {
        SatellightText::detail::put(out.p,value(c,i),bits/8);
        out.p+=bits/8;
      }
      return;
    }
    uint32_t prev=0,last=0;
    for(uint8_t i=0;i<n_;++i) {
      uint32_t x=value(c,i),d=x-last;
      if(i<mode) out.put(x,bits);
      else out.put(columns::zig(mode==2 ? d-prev : d),w);
      prev=d; last=x;
    }
    out.align();
  }
 public:
  SensorStream(uint8_t id,uint32_t flight,uint32_t &seq,uint16_t hz,
               Compression policy=AUTO,uint16_t latencyMs=2000)
    :seq_(seq),flight_(flight),hz_(hz),latency_(latencyMs),id_(id),policy_(policy){}
  bool due(uint32_t now) {
    if(!hz_ || hz_>1000) return false;
    if(started_) {
      uint32_t dt=now-start_;
      uint32_t ticks=(dt<1000 ? dt : dt%1000)*hz_+phase_;
      if(dt<1000 && ticks<1000) return false;
      phase_=ticks>=1000 && ticks<2000 ? ticks-1000 : ticks%1000;
    }
    started_=true; start_=now; return true;
  }
  template<class Port> bool flush(Port &port) {
    if(!n_) return true;
    using namespace SatellightText::detail;
    uint8_t b[24+(T::fields+1)*(1+4*N)];
    b[0]='S'; b[1]='L'; b[2]=1; b[3]=0xe4; b[4]=flags_;
    put(b+5,flight_,4); put(b+9,seq_,4); put(b+13,first_+offset_[n_-1],4);
    b[19]=T::code; b[20]=id_; b[21]=n_;
    columns::Bits out={b+22,0};
    for(uint8_t c=0;c<=T::fields;++c) column(out,c);
    uint16_t end=out.p-b;
    put(b+17,end-19,2); seal(b,end);
    if(port.write(b,end+2)!=size_t(end+2)) return false;
    ++seq_; n_=0; return true;
  }
  template<class Port> bool poll(Port &port,uint32_t now) {
    return !n_ || now-first_<latency_ || flush(port);
  }
  template<class Port> bool add(Port &port,uint32_t now,const T &sample,uint8_t flags=1) {
    if(n_ && (n_==N || flags!=flags_ || now-first_>=latency_ ||
              now-first_<offset_[n_-1]) && !flush(port)) return false;
    if(!n_) { first_=now; flags_=flags; }
    offset_[n_]=now-first_; rows_[n_++]=sample;
    return n_<N || flush(port);
  }
};
}
