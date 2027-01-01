#pragma once
#include "SatellightText.h"

namespace SatellightText {
enum class Packing : uint8_t { Legacy, First, Second, Auto };

namespace packed {
// ZigZag without shifting negative signed integers. Residuals fit int32_t.
inline uint32_t zig(int32_t x) {
  return x < 0 ? uint32_t(-x)*2-1 : uint32_t(x)*2;
}
inline uint8_t width(uint32_t x) {
  uint8_t bits=0;
  while (x) { ++bits; x>>=1; }
  return bits;
}
struct Writer {
  uint8_t *out;
  uint32_t pending;
  uint8_t used;
  // At most 7 buffered bits plus one 18-bit residual.
  void append(uint32_t value,uint8_t bits) {
    if (!bits) return;
    pending |= value << used;
    used += bits;
    while (used>=8) {
      *out++=uint8_t(pending);
      pending>>=8;
      used-=8;
    }
  }
  void finish() { if (used) *out++=uint8_t(pending); }
};

struct Choice {
  uint8_t mode,bits;
  uint16_t bytes;
};
inline uint16_t byteCount(uint16_t bits) { return (bits+7)/8; }

// Called only for valid batches with 2..32 samples. Returns zero to use E2.
// Count the whole payload, including seeds and the final byte's padding.
inline uint16_t encode(uint8_t *dst,const uint16_t *t,const int16_t *x,
                       uint8_t n,Packing strategy) {
  uint16_t minimum=65535, maximum=0;
  uint32_t firstMask=0, secondMask=0;
  int32_t prev=0;
  for (uint8_t i=1;i<n;++i) {
    uint16_t dt=t[i]-t[i-1];
    if (dt<minimum) minimum=dt;
    if (dt>maximum) maximum=dt;
    int32_t d=int32_t(x[i])-x[i-1];
    firstMask |= zig(d);
    if (i>=2) secondMask |= zig(d-prev);
    prev=d;
  }
  uint8_t tw=width(maximum-minimum);
  uint16_t timeBits=(n-1)*tw;
  uint8_t w1=width(firstMask), w2=width(secondMask);
  Choice raw={0,16,uint16_t(9+byteCount(timeBits+16*(n-1)))};
  Choice first={1,w1,uint16_t(9+byteCount(timeBits+w1*(n-1)))};
  Choice second={2,w2,uint16_t(11+byteCount(timeBits+w2*(n-2)))};
  Choice best=first;
  if (strategy==Packing::Second && n>=3) best=second;
  if (strategy==Packing::Auto) {
    if (raw.bytes<=best.bytes) best=raw;
    if (n>=3 && second.bytes<best.bytes) best=second;
    uint16_t legacy=5+(n-1)*(w1<=8 ? 3 : 4);
    if (legacy<=best.bytes) return 0;
  }
  // dst[0] already holds the sensor ID. Time offsets precede value residuals.
  dst[1]=n; dst[2]=best.mode; dst[3]=tw; dst[4]=best.bits;
  detail::put(dst+5,minimum,2);
  detail::put(dst+7,uint16_t(x[0]),2);
  uint8_t seeds=best.mode==2 ? 2 : 1;
  if (seeds==2) detail::put(dst+9,uint16_t(x[1]),2);
  Writer writer={dst+7+2*seeds,0,0};
  if (tw) for (uint8_t i=1;i<n;++i) writer.append(t[i]-t[i-1]-minimum,tw);
  if (best.bits) for (uint8_t i=seeds;i<n;++i) {
    int32_t value=x[i];
    if (best.mode) value-=x[i-1];
    if (best.mode==2) value-=int32_t(x[i-1])-x[i-2];
    writer.append(best.mode ? zig(value) : uint16_t(value),best.bits);
  }
  writer.finish();
  return best.bytes;
}
} // namespace packed
} // namespace SatellightText
