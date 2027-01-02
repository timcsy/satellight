// Deterministic input values, not emulations of buses or calibration.
#include <SateLink.h>
#include <string>
#include <cstdio>
#include <cassert>
uint32_t tick=1000;
enum {HIGH, LOW, OUTPUT, SERIAL_8N1, MSBFIRST, SPI_MODE0, HEX=16,
      ISM_XL_ODR_104Hz,ISM_4g,ISM_GY_ODR_104Hz,ISM_500dps,DEVICE_DISCONNECTED_C=-127};
void delay(unsigned n){tick+=n;}
void pinMode(int,int){}
void digitalWrite(int,int){}
struct UART: Print {
  using Print::write;
  using Print::print;
  using Print::println;
  size_t print(char *s){return Print::print((const char*)s);}
  size_t println(int n){return print(n)+println();}
  size_t println(unsigned n){return print(n)+println();}
  void begin(int,int=0){}
  std::string rx,tx;
  int available(){return rx.size();}
  int read(){char c=rx.front();rx.erase(0,1);return c;}
  size_t write(uint8_t c) override {tx+=char(c);return 1;}
  size_t print(uint8_t a,int base) {assert(base==16);return printf("%X",a);}
  size_t println(uint8_t a,int base){return print(a,base)+println();}
  template<class... A> size_t printf(const char *fmt,A... a) {
    char b[512];int n=snprintf(b,sizeof b,fmt,a...);tx.append(b,n);return n;
  }
} Serial,Serial2,Serial5;
using DeviceAddress=uint8_t[8];
struct OneWire {OneWire(int){} static int crc8(const uint8_t*,int){return 0;}};
struct DallasTemperature {
  DallasTemperature(OneWire*){} void begin(){} void setWaitForConversion(bool){}
  void requestTemperatures(){} int getDeviceCount(){return 2;}
  bool isParasitePowerMode(){return false;}
  float getTempCByIndex(int){return tick==3000?-127:26.3125;}
  float getTempC(const uint8_t*){return 24;}
  bool getAddress(uint8_t *p,int i){for(int j=0;j<8;j++)p[j]=j*19+i;return true;}
};
struct SPISettings{SPISettings(int,int,int){}};
struct SPI {void begin(){} void beginTransaction(SPISettings){} void endTransaction(){}
  uint8_t transfer(int){return 0x12;}} SPI1;
struct I2C {int a; void begin(){} void setClock(int){} void beginTransmission(int n){a=n;}
  int endTransmission(){return a==9||a==0x6b?0:1;}} Wire;
struct sfe_ism_data_t {float xData=125,yData=-500,zData=1000;};
struct SparkFun_ISM330DHCX {
  bool begin(){return true;} void deviceReset(){} bool getDeviceReset(){return true;}
  void setDeviceConfig(){} void setBlockDataUpdate(){} void setAccelDataRate(int){}
  void setAccelFullScale(int){} void setGyroDataRate(int){} void setGyroFullScale(int){}
  bool checkStatus(){return true;} bool getAccel(sfe_ism_data_t*){return true;}
  bool getGyro(sfe_ism_data_t*){return true;}
};
struct SFE_MMC5983MA {
  bool begin(){return true;} void softReset(){}
  bool getMeasurementXYZ(uint32_t*x,uint32_t*y,uint32_t*z){
    *x=131072;*y=131074;*z=131065;return true;
  }
};
struct TinyGPSCustom {
  template<class T> TinyGPSCustom(T&,const char*,int){}
  bool isUpdated(){return true;} const char* value(){return "1";}
};
struct TinyGPSPlus {
  struct Field {
    bool isValid(){return true;} int age(){return 1;}
    double lat(){return 23.0;} double lng(){return 120.31;} double meters(){return 123.5;}
    int value(){return 10;} int hour(){return 11;} int minute(){return 23;} int second(){return 45;}
  } time,location,altitude,satellites;
  bool encode(char c){return c=='\n';}
};
