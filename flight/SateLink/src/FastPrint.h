#pragma once
#include "SatellightText.h"
#ifdef ARDUINO
#include <Arduino.h>
#endif
#include <limits.h>

namespace SatellightText {
struct Reading {
  uint32_t sequence, ms, flight;
  int16_t centiC;
  uint8_t sensor;
  bool valid;
};

struct Immediate {
  template<class Port> Status submit(Port &port, const Reading &s) {
    Frame f;
    if (!temperature(s.centiC, s.valid, s.sensor, s.flight, s.sequence, s.ms, f))
      return BadLine;
    return f.sendTo(port) ? Sent : ShortWrite;
  }
};

// A typed subset of Print. Typed numbers bypass text formatting and parsing.
// Policies are compiled into the caller. No work is done until println().
template<class Port, class Policy = Immediate>
class FastPrint {
  enum Step : uint8_t { Start, Sequence, Tag, Value, Failed };
  Port &port_;
  const Schema schema_;
  const uint8_t sensor_;
  const uint32_t flight_;
  uint32_t seq_, errors_=0;
  Step step_=Start;
  Status last_=Pending;

  bool finish(Status result) {
    step_=Start;
    last_=result;
    if (result==BadLine || result==ShortWrite || result==TooLong) {
      ++errors_;
      return false;
    }
    return true;
  }
  bool emit(int16_t raw, bool valid, uint32_t now) {
    if (step_!=Value || sensor_<18 || sensor_>20) return finish(BadLine);
    Reading r={seq_,now,flight_,raw,sensor_,valid};
    if (schema_==UnitK) ++seq_;
    return finish(policy.submit(port_,r));
  }
  bool sequence(uint32_t n) {
    if (step_!=Sequence) { step_=Failed; return false; }
    seq_=n;
    step_=Tag;
    return true;
  }
 public:
  Policy policy;
  FastPrint(Port &port, Schema schema=UnitJ, uint8_t sensor=18,
            uint32_t flight=1, uint32_t first=1)
    :port_(port),schema_(schema),sensor_(sensor),flight_(flight),seq_(first){}
  Status status() const { return step_==Start ? last_ : Pending; }
  uint32_t errors() const { return errors_; }
  inline __attribute__((always_inline)) bool print(const char *s) {
    if (s && step_==Start && schema_==UnitJ && !strcmp(s,"SECEP,")) step_=Sequence;
    else if (s && step_==Start && schema_==UnitK && !strcmp(s,"$Temp,")) step_=Value;
    else if (s && step_==Tag && !strcmp(s,",TEMP,")) step_=Value;
    else { step_=Failed; return false; }
    return true;
  }
  bool print(unsigned long n) {
#if ULONG_MAX > UINT32_MAX
    if (n>UINT32_MAX) { step_=Failed; return false; }
#endif
    return sequence(uint32_t(n));
  }
  bool print(unsigned int n) { return sequence(n); }
  bool print(long n) {
    if (n<0) { step_=Failed; return false; }
    return print((unsigned long)n);
  }
  bool print(int n) { return print(long(n)); }
  bool println(const char *s) {
    if (step_==Start) {
      int16_t raw;
      bool valid;
      if (!detail::parseLine(s,schema_==UnitJ,seq_,raw,valid)) return finish(BadLine);
      step_=Value;
      return emit(raw,valid,millis());
    }
    if (!s || strcmp(s,"NA")) return finish(BadLine);
    return emit(0,false,millis());
  }
  bool println(float c,int decimals=2) { return decimal(c,decimals); }
  bool println(double c,int decimals=2) { return decimal(c,decimals); }
  bool println(int c,int decimals=2) { return decimal(double(c),decimals); }
 private:
  template<class Real> bool decimal(Real c,int decimals) {
    // Bound before converting. Half-cent ties round away from zero.
    if (decimals!=2 || !(c>=Real(-327.68) && c<=Real(327.67))) return finish(BadLine);
    return emit(int16_t(c*Real(100)+(c<0?Real(-0.5):Real(0.5))),true,millis());
  }
 public:
  bool printlnCenti(int16_t raw, uint32_t now) { return emit(raw,true,now); }
};
}
