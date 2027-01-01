// Included inside the SateLink namespace by the application configuration.
enum Phase { Ground, Ascent, Descent, Recovery };
enum Event { Quiet, Burst, Chute, Impact };
struct FlightState {
  Phase phase=Ground;
  Event event=Quiet;
  uint32_t since=0,duration=0;
  int32_t base=0,peak=0;
  bool initialized=false;
  void trigger(Event e,uint32_t now,uint32_t ms=15000) {
    event=e; since=now; duration=ms;
  }
  Event active(uint32_t now) const {
    return now-since<duration ? event : Quiet;
  }
  // Teaching thresholds, relative to launch. Supply only trusted MSL fixes.
  void observe(int32_t cm,uint32_t now) {
    if(!initialized) { base=peak=cm; initialized=true; }
    if(cm>peak) peak=cm;
    if(phase==Ground && int64_t(cm)-base>=2000) phase=Ascent;
    if(phase==Ascent && int64_t(peak)-cm>=2000) {
      phase=Descent; trigger(Burst,now);
    } else if(phase==Descent && int64_t(cm)-base<=1000) phase=Recovery;
  }
};

enum Traffic { Other, Fix, Height, Barometer, Accel, Gyro, Health, Thermal, Power, Attitude, Light, Humidity, LegacyMotion };
inline Traffic traffic(const uint8_t *p,size_t n) {
  switch(p[3]) {
    case 0xe4: return n>=24 && p[19]>=1 && p[19]<=5 ? Traffic(p[19]) : Other;
    case 1: case 126:return Health;
    case 32:return Fix;
    case 33:return Humidity;
    case 34:return Barometer;
    case 35:case 226:case 227:return Thermal;
    case 48:return LegacyMotion;
    case 49:return Attitude;
    case 64:return Power;
    case 16:return Light;
    default:return Other;
  }
}
inline uint8_t priority(Traffic c,Phase phase,Event event) {
  const bool motion=c==Accel || c==Gyro || c==Attitude || c==LegacyMotion;
  if(c==Health || c==Fix) return 28;
  // Prefer high-rate raw axes to redundant motion products during transitions.
  if(event!=Quiet && (c==Accel || c==Gyro)) return 25;
  if(event!=Quiet && motion) return 11;
  if(event==Impact && c==Power) return 10;
  if(phase==Recovery) return c==Power ? 10 : c==Height ? 7 : 1;
  if(phase==Ground) return c==Power || c==Barometer ? 8 : 3;
  if(phase==Descent) return c==Height ? 9 : motion ? 7 : c==Barometer ? 6 : 2;
  if(c==Height || c==Barometer) return 9;
  if(c==Thermal || c==Humidity) return 7;
  return motion ? 2 : 4;
}
