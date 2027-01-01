#pragma once
#include <stdint.h>
#include <string.h>

namespace SateLink {
// Two independent pages. A receiver advertises only erasures. A zero bit
// permanently retires the slot, including frames restored by parity.
struct SelectiveRepeat {
  struct Page {
    uint32_t id, missing, lastReport, activity, pending;
    uint32_t slot[20];
    uint32_t sentAt[20];
    uint8_t lengths[20], attempts[20];
    uint8_t description[128]; // page number, event start, 20 x (dt,kind,id,CRC)
    uint8_t count,probes,cursor,rounds;
    bool ready,reported;
    bool announce(uint32_t now) const {
      return ready && (!probes || now-activity>=4000);
    }
    bool needed(uint8_t i,uint32_t now,uint16_t wait=1800) const {
      return reported && (pending&(1UL<<i)) &&
        (!sentAt[i] || now-(sentAt[i]-1)>=wait);
    }
  } pages[2]={};
  uint32_t next=0,abandoned=0,confirmed=0,retries=0,requested=0;
  uint8_t buf[29],used=0,which=0;
  Page *building(){
    for(auto &p:pages) if(!p.ready && p.count) return &p;
    for(auto &p:pages) if(!p.ready) return &p;
    return nullptr;
  }
  bool accept(uint32_t id,uint32_t seq,uint32_t mask,uint32_t now){
    for(auto &p:pages) if(p.ready && p.probes && p.id==id){
      if(mask>>p.count || (p.reported && (seq==p.lastReport ||
         seq-p.lastReport>=0x80000000UL))) return false;
      p.activity=now; p.lastReport=seq;
      if(!p.reported){
        p.missing=(1UL<<p.count)-1;
        for(uint8_t i=0;i<p.count;++i) if(mask&(1UL<<i)) ++requested;
      }
      p.reported=true;
      p.missing&=mask;
      p.pending=p.missing;
      if(++p.rounds>=90 && p.missing){++abandoned;p=Page{};return true;}
      if(!p.missing){confirmed+=p.count;p=Page{};}
      return true;
    }
    return false;
  }
};
}
