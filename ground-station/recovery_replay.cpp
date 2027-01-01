#include <RecoveryLink.h>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <algorithm>
using namespace SateLink;
struct Journal {
  FILE *fp=tmpfile();
  bool seek(uint32_t p){return !fseek(fp,p,SEEK_SET);}
  int read(uint8_t *b,int n){return fread(b,1,n,fp);}
  size_t write(const uint8_t *p,size_t n){return fwrite(p,1,n,fp);}
  ~Journal(){fclose(fp);}
};
struct Radio {
  FILE *rx=fopen("received.bin","wb");
  uint32_t now=0,tokens=0,sent=0,delivered=0,interval=0,blocked=0,dropped=0,parity=0,copies=0,back=0;
  unsigned seed,loss;
  std::vector<unsigned> delays;
  bool down=false;
  size_t write(const uint8_t *p,size_t n){
    sent+=n;
    if(p[3]==230)parity+=n;
    if(p[3]==229)(p[19]==1?copies:back)+=n;
    if(down || tokens<n*1000){++blocked;return n;}
    tokens-=n*1000;
    seed=seed*1664525u+1013904223u;
    if((seed>>8)%100<loss){++dropped;return n;}
    if(p[3]==228 && p[19]==1) delays.push_back(now-recovery::get(p+13));
    delivered+=n;interval+=n;
    assert(fwrite(p,1,n,rx)==n);
    return n;
  }
};
int main(int argc,char **argv){
  assert(argc==6);
  unsigned rate=atoi(argv[1]),outage=atoi(argv[3]),mode=atoi(argv[4]);
  Radio r;r.loss=atoi(argv[2]);r.seed=atoi(argv[5]);
  Journal journal;
  assert(journal.fp && r.rx);
  RecoveryLink<Journal,16> enhanced(journal,1,384,2048,true);
  enhanced.fec=mode&1;enhanced.redundancy=mode&2;enhanced.replay=mode&4;enhanced.repeatMotion=mode&2;
  Downlink<16,128> original(rate);
  FlightState state;state.phase=Ascent;
  FILE *source=fopen("source.bin","rb"),*trace=fopen("trace.csv","w");
  assert(source && trace);
  fprintf(trace,"ms,capacity,estimated,delivered_Bps\n");
  uint8_t frame[128];
  bool have=fread(frame,1,19,source)==19;
  for(unsigned t=1080000;t<1320000;t+=10){
    unsigned speed=rate ? rate : ((t/30000)%2 ? 384:1536);
    r.now=t;r.down=t>=1105400 && t<1105400+outage*1000;
    r.tokens=r.down?0:r.tokens+10*speed;
    if(r.tokens>256000)r.tokens=256000;
    if(t==1110410){state.phase=Descent;state.trigger(Burst,t);}
    if(t%2000==0 && t>1080000){
      if(!r.down) {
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
    if(mode) while(enhanced.send(r)){}
    else while(original.send(r)){}
  }
  assert(!have && enhanced.good() && !enhanced.errors);
  fclose(r.rx);fclose(trace);fclose(source);
  std::sort(r.delays.begin(),r.delays.end());
  unsigned p95=r.delays.empty()?0:r.delays[r.delays.size()*95/100];
  printf("%u %u %u %u %u %u %u %u\n",r.sent,r.delivered,r.blocked,r.dropped,r.parity,r.copies,r.back,p95);
}
