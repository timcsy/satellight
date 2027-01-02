#include <SensorStream.h>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
using namespace SateLink;
struct Port {
  std::vector<uint8_t> data;
  size_t write(const uint8_t *p,size_t n) {
    data.insert(data.end(),p,p+n);
    return n;
  }
} port;
struct Row { uint32_t k,t,flags,x[7]; };
int main(int argc,char **argv) {
#ifdef _WIN32
  _setmode(_fileno(stdin),_O_BINARY);
  _setmode(_fileno(stdout),_O_BINARY);
#endif
  if(argc!=2) return 1;
  int m=atoi(argv[1]);
  Compression mode=m<0?OFF:Compression(m);
  uint32_t seq=0;
  SensorStream<GPS,4> gps(32,1,seq,1,mode,4000);
  SensorStream<Altitude> alt(33,1,seq,5,mode);
  SensorStream<Pressure> bar(17,1,seq,4,mode);
  SensorStream<Acceleration> acc(48,1,seq,50,mode);
  SensorStream<Gyroscope> gyro(48,1,seq,25,mode);
  std::vector<Row> rows;
  Row row;
  while(fread(&row,sizeof row,1,stdin)) rows.push_back(row);
  port.data.reserve(rows.size()*64);
  auto start=std::chrono::steady_clock::now();
  for(auto &r:rows) {
    auto x=r.x;
    GPS g={x[0],int32_t(x[1]),int32_t(x[2]),int32_t(x[3]),uint8_t(x[4]),uint8_t(x[5]),uint16_t(x[6])};
    Acceleration a={int16_t(x[0]),int16_t(x[1]),int16_t(x[2])};
    switch(r.k) {
      case 1:gps.add(port,r.t,g,r.flags);if(m<0)gps.flush(port);break;
      case 2:alt.add(port,r.t,{int32_t(x[0])},r.flags);if(m<0)alt.flush(port);break;
      case 3:bar.add(port,r.t,{x[0]},r.flags);if(m<0)bar.flush(port);break;
      case 4:acc.add(port,r.t,a,r.flags);if(m<0)acc.flush(port);break;
      case 5:gyro.add(port,r.t,{a.x,a.y,a.z},r.flags);if(m<0)gyro.flush(port);break;
      default:return 2;
    }
  }
  gps.flush(port);alt.flush(port);bar.flush(port);acc.flush(port);gyro.flush(port);
  fprintf(stderr,"%lld", (long long)std::chrono::duration_cast<std::chrono::nanoseconds>(
      std::chrono::steady_clock::now()-start).count());
  fwrite(port.data.data(),1,port.data.size(),stdout);
}
