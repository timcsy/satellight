#include "boards.h"
int main(int argc,char**) {
  assert(Telemetry.begin(Serial,argc>1));
  if(argc>2) assert(Telemetry.groupLines());
  Telemetry.println("CH0 raw= 530 Vadc=0.647V Vin=1.094V");
  Telemetry.println("CH1 raw= 531 Vadc=0.648V Vin=1.433V");
  Telemetry.println("$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47");
  tick+=100;
  Telemetry.print("$ADC,");Telemetry.print(5.25,2);Telemetry.print(",");Telemetry.println(7.1,1);
  tick+=1000;Telemetry.poll();
  Telemetry.print("$GPS,");Telemetry.print(22.99,6);Telemetry.print(",");Telemetry.print(120.21,6);
  Telemetry.print(",");Telemetry.print(21.25,2);Telemetry.print(",");Telemetry.println(1);
  tick+=1000;Telemetry.poll();
  Telemetry.println("$ADC,5.31,7.12,1.23,3.14,3.3,5.0,3.3");
  tick+=1000;Telemetry.poll();
  Telemetry.println("$Label,未知,002,,NA");
  for(int i=0;i<20;i++) {
    tick+=50;
    Telemetry.print("Readout = ");
    Telemetry.print(100000+i);
    Telemetry.printf(" V\t%03d\n",i);
    assert(Telemetry.poll());
  }
  assert(Telemetry.flush() && !Telemetry.errors());
  fwrite(Serial.tx.data(),1,Serial.tx.size(),stdout);
}
