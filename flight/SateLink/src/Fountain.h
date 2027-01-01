#pragma once
#include <stdint.h>
#include <string.h>

namespace SateLink {
// Systematic random linear fountain over GF(256). Only the active equations
// and journal offsets reside in SRAM. More rows can be generated on demand.
struct Fountain {
  static const uint8_t width=16;
  uint32_t slots[width],generation=0;
  uint8_t sum[4][119],count=0,row=0,column=0,size=0,limit=0;
  uint32_t state[4];
  uint32_t holdoffMs=60000UL; // from start of pre-event window
  bool closing=false;
  static uint8_t multiply(uint8_t a,uint8_t b){
    uint8_t v=0;
    while(b){
      if(b&1)v^=a;
      a=uint8_t(a<<1)^((a&128)?0x1d:0);
      b>>=1;
    }
    return v;
  }
  void beginRows(){
    for(uint8_t j=0;j<4;++j)state[j]=uint32_t(row+j+1)*2654435761UL;
    size=column=0;
    memset(sum,0,sizeof sum);
  }
  void mix(const uint8_t *p,uint8_t n){
    // Four rows share a single journal read. Use one factor per column.
    for(uint8_t j=0;j<4 && row+j<limit;++j){
      state[j]=state[j]*1664525UL+1013904223UL;
      uint8_t factor=uint8_t(state[j]>>24);
      if(!factor)factor=1;
      // Two 4-bit tables cost 32 transient bytes rather than a 64 KiB table.
      uint8_t lo[16]={},hi[16]={};
      for(uint8_t k=1;k<16;++k){
        lo[k]=multiply(factor,k);
        hi[k]=multiply(lo[k],16);
      }
      for(uint8_t i=0;i<n;++i)sum[j][i]^=lo[p[i]&15]^hi[p[i]>>4];
    }
    if(n>size)size=n;
    ++column;
  }
  void reset(){
    count=limit=row=column=size=0;
    closing=false;
    ++generation;
  }
};
}

namespace SateLink {
// One index into the existing journal. No sample payloads are retained.
struct SlidingFountain : Fountain {
  static const uint8_t capacity=192;
  uint16_t offset[capacity];
  uint32_t base=0;
  uint8_t used=0,step=0,start=0,pass=0,stride=0;
  void remember(uint32_t slot){
    if(!used)base=slot;
    offset[used++]=uint16_t(slot-base);
  }
  void prepare(bool urgent){
    step=urgent ? 16 : 11;
    stride=(used+15)/16;
    for(;;++stride){
      uint8_t a=used,b=stride;
      while(b){uint8_t r=a%b;a=b;b=r;}
      if(a==1)break;
    }
    count=used<width?used:width;
    pass=start=0;
    window();
  }
  void window(){
    row=pass*4;
    limit=row+(used<10 ? (used+1)/2 : 4);
    beginRows();
  }
  uint32_t slot() const {
    return base+offset[((uint16_t(start)+column)*stride)%used];
  }
  bool slide(){
    if(used>width && start+step<used){
      start+=step;
    } else {
      if(pass || used<10)return false;
      pass=1;
      start=used>width ? step/2 : 0;
    }
    window();
    return true;
  }
  void clear(){used=0;reset();}
};
}
