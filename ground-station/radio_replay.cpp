// Host harness for the exact Arduino journal, encoders and queue.
#include <Downlink.h>
#include <cassert>
#include <cstdio>
#include <cstdlib>
using namespace SateLink;
struct FileSink {
  FILE *f;
  FileSink(const char *name):f(fopen(name,"wb")) { assert(f); }
  size_t write(const uint8_t *b,size_t n) { return fwrite(b,1,n,f); }
  ~FileSink(){ assert(fclose(f)==0); }
};
struct Input { uint32_t k,t,q,x[7]; };
struct Tap {
  Downlink<16,128> &link;
  FileSink &offered;
  size_t write(const uint8_t *p,size_t n) {
    assert(offered.write(p,n)==n);
    return link.write(p,n);
  }
};
struct Broken { size_t write(const uint8_t*,size_t n){return n-1;} };
void faults(){
  Broken broken;
  RawLog<Broken> raw(broken,1);
  assert(!raw.record(17,1,Pressure{100000}) && !raw.good() && !raw.count());
  FlightState s;
  s.trigger(Burst,0xfffffffe,5);
  assert(s.active(1)==Burst && s.active(3)==Quiet);
  Downlink<2,64> q(0,100);
  q.tick(0xfffffff0,s);
  uint32_t seq=0;
  SensorStream<Pressure> stream(17,1,seq,4);
  assert(stream.add(q,0,Pressure{100000}) && stream.flush(q));
  q.tick(85,s);
  assert(!q.pending() && q.expired==1);
  q.bytesPerSecond=1000;
  q.tick(200,s);
  assert(stream.add(q,200,Pressure{100000}) && stream.flush(q));
  assert(!q.send(broken) && q.errors==1);
}
int main(int argc,char **argv){
  assert(argc==4);
  faults();
  FILE *in=fopen("inputs.dat","rb");
  assert(in);
  FileSink file("raw.bin"),old("legacy.bin"),offered("offered.bin"),radio("tx.bin");
  RawLog<FileSink> raw(file,1),legacy(old,1);
  int rate=atoi(argv[1]);
  Downlink<16,128> link(rate,2500,atoi(argv[2]));
  Tap tap{link,offered};
  uint32_t seq=0,end=atoi(argv[3]);
  SensorStream<GPS,4> gps(32,1,seq,1,AUTO,4000);
  SensorStream<Altitude> alt(33,1,seq,5);
  SensorStream<Pressure> bar(17,1,seq,4);
  SensorStream<Acceleration> acc(48,1,seq,50);
  SensorStream<Gyroscope> gyro(48,1,seq,25);
  FlightState state;
  Input r;
  bool have=fread(&r,sizeof r,1,in);
  for(uint32_t now=0;now<=end+3000;now+=10){
    if(now==1140000) state.trigger(Chute,now);
    if(now==1800000) state.trigger(Impact,now);
    if(rate==0) link.bytesPerSecond=now>=1100000 && now<1120000 ? 0 : now/60000%2 ? 256 : 1024;
    link.tick(now,state);
    while(have && r.t<=now){
      auto x=r.x;
      uint32_t t=r.t;
      uint8_t q=r.q;
      switch(r.k){
        case 0:{
          uint8_t p[1045]; assert(x[0]<=sizeof p && fread(p,1,x[0],in)==x[0]);
          assert(legacy.legacy(p,x[0]) && tap.write(p,x[0])==x[0]); break;
        }
        case 1:{
          GPS v={x[0],int32_t(x[1]),int32_t(x[2]),int32_t(x[3]),uint8_t(x[4]),uint8_t(x[5]),uint16_t(x[6])};
          assert(raw.record(32,t,v,q) && gps.add(tap,t,v,q));break;
        }
        case 2:{
          Altitude v={int32_t(x[0])};
          assert(raw.record(33,t,v,q));
          if(q==1) state.observe(v.mslCm,now);
          link.tick(now,state);
          assert(alt.add(tap,t,v,q));break;
        }
        case 3:{
          Pressure v={x[0]};
          assert(raw.record(17,t,v,q) && bar.add(tap,t,v,q));break;
        }
        case 4:{
          Acceleration v={int16_t(x[0]),int16_t(x[1]),int16_t(x[2])};
          assert(raw.record(48,t,v,q) && acc.add(tap,t,v,q));break;
        }
        case 5:{
          Gyroscope v={int16_t(x[0]),int16_t(x[1]),int16_t(x[2])};
          assert(raw.record(48,t,v,q) && gyro.add(tap,t,v,q));break;
        }
        default:abort();
      }
      have=fread(&r,sizeof r,1,in);
    }
    assert(gps.poll(tap,now) && alt.poll(tap,now) && bar.poll(tap,now) &&
           acc.poll(tap,now) && gyro.poll(tap,now));
    if(now==end) assert(gps.flush(tap)&&alt.flush(tap)&&bar.flush(tap)&&acc.flush(tap)&&gyro.flush(tap));
    while(link.send(radio)){}
  }
  assert(!have && !link.pending() && !link.errors && !link.oversized);
  printf("%lu %lu %lu %d\n",(unsigned long)link.omitted,(unsigned long)link.expired,
    (unsigned long)raw.count(),int(state.phase));
  fclose(in);
}
