#include <RecoveryLink.h>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <set>
#include <algorithm>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#endif
using namespace SateLink;
struct Journal {
  unsigned reads=0;
  FILE *fp=tmpfile();
  bool seek(uint32_t p){return !fseek(fp,p,SEEK_SET);}
  int read(uint8_t *b,int n){++reads;return fread(b,1,n,fp);}
  size_t write(const uint8_t *p,size_t n){return fwrite(p,1,n,fp);}
  ~Journal(){fclose(fp);}
};
struct Radio {
  FILE *rx=fopen("received.bin","wb");
  uint32_t now=0,tokens=0,sent=0,delivered=0,interval=0,blocked=0,dropped=0,parity=0,copies=0,back=0;
  unsigned seed,loss;
  std::vector<unsigned> delays;
  bool down=false,interactive=false;
  std::vector<uint8_t> inbox;
  unsigned manifests=0,repeated=0,packets=0;
  std::set<std::vector<uint8_t>> attempted;
  size_t write(const uint8_t *p,size_t n){
    sent+=n;
    ++packets;
    // Match original batches before the channel drops or blocks anything.
    if(interactive && (p[3]==228 || p[3]==229 || p[3]==234 || p[3]==235)){
      bool compact=p[3]==229 && p[19]==4;
      const uint8_t *b=p+(p[3]==229 && !compact ? 20 : 0);
      std::vector<uint8_t> key(b+4,b+9);
      if(compact)key.insert(key.end(),p+24,p+n-4);
      else key.insert(key.end(),b+13,b+19+recovery::get(b+17,2));
      if(!attempted.insert(key).second)repeated+=n;
    }
    if(p[3]==236 || p[3]==237 || p[3]==238){
      if(!p[24]){
        std::vector<uint8_t> key(p+4,p+9);
        key.insert(key.end(),p+29,p+n-4);
        if(!attempted.insert(key).second)repeated+=n;
      }else parity+=n;
    }
    if(p[3]==232)manifests+=n;
    if(p[3]==234 || p[3]==235)back+=n;
    if(p[3]==230)parity+=n;
    if(p[3]==229)(p[19]!=2?copies:back)+=n;
    if(down || tokens<n*1000){++blocked;return n;}
    tokens-=n*1000;
    seed=seed*1664525u+1013904223u;
    if((seed>>8)%100<loss){++dropped;return n;}
    if(p[3]==228 && p[19]==1) delays.push_back(now-recovery::get(p+13));
    if(interactive) inbox.insert(inbox.end(),p,p+n);
    delivered+=n;interval+=n;
    assert(fwrite(p,1,n,rx)==n);
    return n;
  }
};
int main(int argc,char **argv){
  assert(argc==6 || argc==7);
#ifdef _WIN32
  _setmode(_fileno(stdin),_O_BINARY);
  _setmode(_fileno(stdout),_O_BINARY);
#endif
  unsigned rate=atoi(argv[1]),outage=atoi(argv[3]),mode=atoi(argv[4]);
  Radio r;r.loss=atoi(argv[2]);r.seed=atoi(argv[5]);
  r.interactive=argc==7;
  unsigned blackout=r.interactive && argv[6][0]!='p' ? 1080000UL+atoi(argv[6])*1000UL : 1105400UL;
  Journal journal;
  assert(journal.fp && r.rx);
  RecoveryLink<Journal,16> enhanced(journal,1,384,2048,true);
  enhanced.fec=mode&1;enhanced.redundancy=mode&2;enhanced.replay=mode&4;enhanced.repeatMotion=mode&2;
  enhanced.selective=mode&16;
  ProgressiveFountain fountain;
  if(!(mode&4096))fountain.holdoffMs=80000UL;
  if(!(mode&1024) || (mode&2048))fountain.holdoffMs=60000UL;
  if(mode&256)fountain.holdoffMs=90000UL;
  if(mode&4096)enhanced.enableProgressive(fountain);
  else if(mode&1024)enhanced.enableLayered(fountain);
  else if(mode&512)enhanced.enableSliding(fountain);
  else if(mode&128)enhanced.enableFountain(fountain);
  else if(mode&64)enhanced.enableAdaptive();
  else if(mode&32)enhanced.enableHybrid();
  Downlink<16,128> original(rate);
  if(r.interactive){
    HybridPolicy h;
    h.enabled=true;h.poll(0xffffff00);
    h.poll(4744);assert(!h.fallback);
    h.poll(4745);assert(h.fallback);
    h.report(5000,200);assert(h.fallback);
    h.report(7000,200);assert(!h.fallback && h.recoveries==1);
    h.sent=2000;h.report(9000,10);
    assert(h.groupSize()==6 && h.retryMs()==1100 && h.retryLimit()==10);
    for(unsigned i=1;i<=8;i++){h.sent=400;h.report(9000+i*2000,200);}
    assert(h.groupSize()==12 && h.retryMs()==2200);
    SelectiveRepeat a;
    auto &p=a.pages[0];
    p.id=4;p.count=5;p.probes=1;p.ready=true;
    assert(!a.accept(8,1,1,1) && !a.accept(4,1,32,1));
    assert(a.accept(4,0xffffffff,0x15,1));
    assert(p.needed(0,1) && !p.needed(1,1) && p.needed(2,1));
    assert(!a.accept(4,0xffffffff,0,2));
    assert(a.accept(4,0,0x1e,3) && p.pending==0x14);
    assert(!a.accept(4,0xfffffffe,0x1f,4));
    p.sentAt[2]=0xffffff01;
    assert(!p.needed(2,10) && p.needed(2,2000));
    assert(a.accept(4,1,0,5) && a.confirmed==5 && !p.ready);
    assert(!a.accept(4,2,1,6));
  }
  FlightState state;state.phase=Ascent;
  FILE *diagnostics=nullptr;
  if(mode&32){
    diagnostics=fopen("link.csv","w");
    assert(diagnostics);
    fprintf(diagnostics,"ms,simplex,budget,deficit,group,retry_ms,transitions,recoveries,blind_frames,gps_replaced\n");
  }
  FILE *source=fopen("source.bin","rb"),*trace=fopen("trace.csv","w");
  assert(source && trace);
  fprintf(trace,"ms,capacity,estimated,delivered_Bps\n");
  uint8_t frame[128];
  bool have=fread(frame,1,19,source)==19;
  for(unsigned t=1080000;t<1320000;t+=10){
    unsigned speed=rate ? rate : ((t/30000)%2 ? 384:1536);
    r.now=t;r.down=t>=blackout && t<blackout+outage*1000;
    r.tokens=r.down?0:r.tokens+10*speed;
    if(r.tokens>256000)r.tokens=256000;
    if(t==1110410){state.phase=Descent;state.trigger(Burst,t);}
    if(r.interactive && t%500==0){
      uint32_t bytes=r.inbox.size();
      assert(fwrite(&bytes,4,1,stdout)==1);
      if(bytes) assert(fwrite(r.inbox.data(),1,bytes,stdout)==bytes);
      fflush(stdout);
      r.inbox.clear();
      uint32_t len;
      assert(fread(&len,4,1,stdin)==1 && len<=4096);
      for(unsigned i=0;i<len;i++){
        int b=getchar(); assert(b!=EOF);
        if(!r.down)enhanced.feedback(b,t);
      }
    }
    if(t%2000==0 && t>1080000){
      if(!r.down && !r.interactive) {
        using namespace SatellightText::detail;
        uint8_t report[23]={'S','L',1,0xe7,1};
        put(report+5,1,4); put(report+9,t/2000,4);
        put(report+13,t,4); put(report+17,2,2); put(report+19,r.interval/2,2);
        seal(report,21);
        bool ok=false;
        for(uint8_t b:report) ok=enhanced.estimate.feed(b,t,1);
        assert(ok);
      }
      fprintf(trace,"%u,%u,%u,%u\n",t,r.down?0:speed,mode?enhanced.estimate.rate:speed,r.interval/2);
      r.interval=0;
    }
    if(mode) enhanced.tick(t,state);
    else {original.bytesPerSecond=speed;original.tick(t,state);}
    while(have && recovery::get(frame+13)<=t){
      unsigned n=21+recovery::get(frame+17,2);
      assert(n<=128 && fread(frame+19,1,n-19,source)==n-19);
      assert(recovery::valid(frame,n));
      assert((mode?enhanced.write(frame,n):original.write(frame,n))==n);
      have=fread(frame,1,19,source)==19;
    }
    if(diagnostics && t%500==0){
      auto &h=enhanced.hybrid;
      fprintf(diagnostics,"%u,%d,%u,%u,%u,%u,%lu,%lu,%lu,%lu\n",t,h.fallback,enhanced.budget(),h.deficit,h.groupSize(),h.retryMs(),
        (unsigned long)h.switches,(unsigned long)h.recoveries,(unsigned long)enhanced.blindFrames,(unsigned long)enhanced.gpsReplaced);
    }
    if(mode) while(enhanced.send(r)){}
    else while(original.send(r)){}
  }
  assert(!have && enhanced.good() && !enhanced.errors);
  if(diagnostics){
    fclose(diagnostics);
    FILE *cost=fopen("cost.csv","w");
    assert(cost);
    fprintf(cost,"%u,%u,%u\n",r.repeated,r.packets,journal.reads);
    fclose(cost);
  }
  fclose(r.rx);fclose(trace);fclose(source);
  std::sort(r.delays.begin(),r.delays.end());
  unsigned p95=r.delays.empty()?0:r.delays[r.delays.size()*95/100];
  if(r.interactive)printf("%u %lu %lu %lu %lu %lu ",r.manifests,(unsigned long)enhanced.arq.next,
    (unsigned long)enhanced.arq.confirmed,(unsigned long)enhanced.arq.requested,
    (unsigned long)enhanced.arq.retries,(unsigned long)enhanced.arq.abandoned);
  printf("%u %u %u %u %u %u %u %u\n",r.sent,r.delivered,r.blocked,r.dropped,r.parity,r.copies,r.back,p95);
}
