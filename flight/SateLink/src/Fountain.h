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

namespace SateLink {
// Local rows are sent while scanning. Revisit the trigger and then mix
// across groups. All layers share the same SD offsets and four accumulators.
struct LayeredFountain : SlidingFountain {
  LayeredFountain(){holdoffMs=80000UL;}
  enum Layer { Local, Critical, Across };
  Layer layer=Local;
  uint32_t important=0;
  uint8_t next=0;
  bool busy=false,split=false;
  void append(uint32_t at,uint32_t msFromWindow){
    if(msFromWindow>=3500 && msFromWindow<=6700)important|=1UL<<(used/8);
    remember(at);
  }
  void local(uint8_t index,uint8_t first,uint8_t rows){
    start=index;
    count=used-index<8 ? used-index : 8;
    row=first;
    // Scale the last, incomplete block to its actual size.
    limit=row+(rows*count+7)/8;
    beginRows();
  }
  bool prepareLayer(bool urgent){
    busy=urgent;
    if(next<used){
      layer=Local;
      local(next,0,busy?1:2);
      next=used;
      return true;
    }
    if(important){
      layer=Critical;
      uint8_t i=0;
      while(!(important&(1UL<<i)))++i;
      important&=~(1UL<<i);
      local(i*8,4,busy?4:12);
      return true;
    }
    if(used<2)return false;
    layer=Across;
    prepare(false);
    step=16;
    return true;
  }
  uint32_t sourceSlot() const {
    return layer==Across ? slot() : base+offset[start+column];
  }
  // Return true once the complete segment has been emitted.
  bool advanceLayer(){
    if(layer==Across){
      if(start+step>=used)return true;
      start+=step;
      window();
      return false;
    }
    if(!closing && !split && used<capacity){
      count=limit=row=column=size=0;
      return false;
    }
    return !prepareLayer(busy);
  }
  void discard(){split=false;next=0;important=0;clear();}
};
}

namespace SateLink {
// Causal, bounded anytime protection. The two age sweeps use distinct
// GF rows over old blocks without allocating a second set of accumulators.
struct ProgressiveFountain : LayeredFountain {
  uint32_t seen[2]={},alertTime=0,alertSent=0;
  uint8_t phase=0,previewBlocks=0,age=0,alertType=0,alerts=0;
  bool ageRow=false,selected=false;
  ProgressiveFountain(){holdoffMs=25000UL;}
  void announce(uint32_t t,uint8_t type){
    alertTime=t;alertType=type;alerts=0;
  }
  bool due(uint32_t t) const {
    return alertType && alerts<11 && (!alerts || t-alertSent>=(alerts==1?800UL:alerts<6?4000UL:30000UL));
  }
  void restart(){
    phase=previewBlocks=age=0;ageRow=selected=false;
    seen[0]=seen[1]=0;
  }
  void refine(){
    ++phase;seen[0]=seen[1]=0;
  }
  // A batch is assigned exactly once, using its real final sample time.
  bool choose(uint32_t dt,uint8_t kind,bool eligible){
    if(selected)return true; // re-read a loaded slot after a duplex transition
    bool first=false;
    if(eligible && dt<20000UL){
      const uint32_t bit=1UL<<(dt/1000);
      first=!(seen[kind-4]&bit);
      seen[kind-4]|=bit;
    }
    uint8_t level=first ? 0 : eligible && dt>=3500 && dt<=6700 ? 1 : 2;
    return phase==level;
  }
  bool revisit(){
    if(!used || used%8 || busy || closing || split || used==capacity)return false;
    uint8_t delay=age==0 ? 16 : 64;
    if(used<delay+8)return false;
    uint8_t pos=used-delay-8;
    if(pos/8>=previewBlocks)return false;
    local(pos,age==0?16:20,2);
    layer=Local;ageRow=true;
    return true;
  }
  bool advanceProgress(){
    if(layer==Local && !closing && !split && used<capacity){
      if(!ageRow){
        if(phase==0)previewBlocks=used/8;
        age=0;
      } else ++age;
      while(age<2){
        if(revisit())return false;
        ++age;
      }
      ageRow=false;
    }
    return advanceLayer();
  }
};
}
