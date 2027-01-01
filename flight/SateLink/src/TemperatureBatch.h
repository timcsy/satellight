#pragma once
#include "PackedTemperature.h"

namespace SatellightText {
// Experimental E2. Every batch starts with a signed absolute sample.
// All channels on a link must share the same next sequence number.
struct Delta8 {
  int32_t operator()(int16_t previous, int16_t current) const {
    return int32_t(current) - previous;
  }
};

template <uint8_t N, class Difference=Delta8> class TemperatureBatch {
  static_assert(N >= 2 && N <= 32, "Use batches of 2..32 samples");
  uint16_t offsets_[N];
  int16_t samples_[N];
  uint8_t used_ = 0;
  uint32_t first_ = 0;
  const uint8_t sensor_;
  const uint32_t flight_;
  const uint16_t latency_;
  const bool compress_;
  uint32_t &next_;
  // Refer to the optional codec only when the sketch opts in.
  using PackFn = uint16_t (*)(uint8_t *,const uint16_t *,const int16_t *,uint8_t,Packing);
  PackFn pack_=nullptr;
  Packing packing_=Packing::Legacy;
 public:
  Difference difference;
  bool setPacking(Packing mode) {
    if (used_) return false;
    if (mode>Packing::Auto) return false;
    pack_=mode==Packing::Legacy ? nullptr : packed::encode;
    packing_=mode;
    return true;
  }
  uint8_t pending() const { return used_; }
  TemperatureBatch(uint8_t sensor, uint32_t flight, uint32_t &next,
                   uint16_t latencyMs, bool compress = true)
    : sensor_(sensor), flight_(flight), latency_(latencyMs),
      compress_(compress), next_(next) {}

  // Short writes consume the sequence and discard that batch. Check every result.
  template <typename Port> bool flush(Port &port) {
    if (!used_) return true;
    uint8_t n=used_;
    used_=0;
    if (n==1) {
      Frame f;
      return temperature(samples_[0],true,sensor_,flight_,next_++,first_,f) && f.sendTo(port);
    }
    bool delta=compress_;
    // 21 B envelope + 11 B metadata + at most 34 bits per interval.
    uint8_t b[32+(34*(N-1)+7)/8];
    b[0]='S'; b[1]='L'; b[2]=1; b[3]=0xE2; b[4]=1;
    detail::put(b+5,flight_,4); detail::put(b+9,next_++,4);
    detail::put(b+13,first_+offsets_[n-1],4);
    b[19]=sensor_; b[20]=n; b[21]=delta;
    detail::put(b+22,uint16_t(samples_[0]),2);
    if (pack_) {
      uint16_t len=pack_(b+19,offsets_,samples_,n,packing_);
      if (len) {
        b[3]=0xE3;
        detail::put(b+17,len,2);
        constexpr uint16_t prefix=detail::headerCRC(0xE3,1);
        detail::seal(b,len+19,prefix,5);
        return port.write(b,len+21)==size_t(len+21);
      }
    }
    uint16_t pos=24;
    // A custom difference may decline compression. Invalid differences
    // always fall back to absolute values, never corrupt the next reading.
    for (uint8_t i=1; delta && i<n; ++i) {
      int32_t d=difference(samples_[i-1],samples_[i]);
      if (d < -128 || d > 127 || int32_t(samples_[i-1])+d != samples_[i]) {
        delta=false;
        break;
      }
      detail::put(b+pos,offsets_[i]-offsets_[i-1],2);
      b[pos+2]=uint8_t(d);
      pos+=3;
    }
    if (!delta) {
      b[21]=0;
      pos=24;
      for (uint8_t i=1; i<n; ++i) {
        detail::put(b+pos,offsets_[i]-offsets_[i-1],2);
        detail::put(b+pos+2,uint16_t(samples_[i]),2);
        pos+=4;
      }
    }
    detail::put(b+17,pos-19,2);
    constexpr uint16_t seed=detail::headerCRC(0xE2,1);
    detail::seal(b,pos,seed,5);
    return port.write(b,pos+2)==size_t(pos+2);
  }

  template <typename Port> bool poll(Port &p, uint32_t now) {
    return !used_ || uint32_t(now-first_)<latency_ || flush(p);
  }
  template <typename Port> bool add(Port &p, uint32_t now, int16_t raw, bool valid=true) {
    if (sensor_<18 || sensor_>20) return false;
    bool ok=poll(p,now);
    if (!valid) {
      if (!flush(p)) ok=false;
      Frame f;
      return temperature(0,false,sensor_,flight_,next_++,now,f) && f.sendTo(p) && ok;
    }
    if (!used_) first_=now;
    offsets_[used_]=uint16_t(now-first_);
    samples_[used_++]=raw;
    return (used_<N && latency_ ? true : flush(p)) && ok;
  }
};

// Advance the original clock, skip missed slots, never invent old measurements.
class Every {
  uint32_t last_;
  const uint16_t period_;
 public:
  Every(uint16_t periodMs, uint32_t start=0):last_(start),period_(periodMs){}
  bool due(uint32_t now) {
    uint32_t elapsed=now-last_;
    if (!period_ || elapsed<period_) return false;
    last_=now-elapsed%period_;
    return true;
  }
};
}
