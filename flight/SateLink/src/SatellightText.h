#pragma once
#include <stdint.h>
#ifdef __AVR__
#include <util/crc16.h>
#endif
#include <string.h>

namespace SatellightText {
struct Frame {
  uint8_t bytes[24];
  template <typename Port> bool sendTo(Port &port) const {
    return port.write(bytes, sizeof bytes) == sizeof bytes;
  }
};

namespace detail {
inline void put(uint8_t *out, uint32_t x, uint8_t n) {
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
  memcpy(out, &x, n);
#else
  while (n--) { *out++ = uint8_t(x); x >>= 8; }
#endif
}
// CRC-16/CCITT-FALSE. Fold the three constant header bytes at compile time.
constexpr uint16_t crcBits(uint16_t x, unsigned bits=8) {
  return bits ? crcBits(uint16_t((x<<1) ^ ((x&0x8000u)?0x1021u:0)),bits-1) : x;
}
constexpr uint16_t headerCRC(uint8_t type, uint8_t flags) {
  return crcBits(crcBits(crcBits(0xffffu ^ 0x100u) ^ (uint16_t(type)<<8)) ^
                 (uint16_t(flags)<<8));
}
inline void seal(uint8_t *b, uint16_t end, uint16_t crc=0xffff, uint8_t start=2) {
  for (uint16_t i=start; i<end; ++i) {
#ifdef __AVR__
    crc = _crc_xmodem_update(crc,b[i]);
#else
    uint8_t x = (crc >> 8) ^ b[i];
    x ^= x >> 4;
    crc = (crc << 8) ^ (uint16_t(x) << 12) ^ (uint16_t(x) << 5) ^ x;
#endif
  }
  put(b+end, crc, 2);
}
inline bool number(const char *&p, uint32_t &out) {
  if (*p < '0' || *p > '9') return false;
  out = 0;
  while (*p >= '0' && *p <= '9') {
    uint8_t digit = *p++ - '0';
    if (out > (UINT32_MAX - digit) / 10) return false;
    out = out * 10 + digit;
  }
  return true;
}
} // namespace detail

// Native v1 path. No string formatting, parsing, heap or line buffer.
inline bool temperature(int16_t raw, bool valid, uint8_t sensor, uint32_t flight,
                        uint32_t seq, uint32_t ms, Frame &out) {
  using detail::put;
  if (sensor < 18 || sensor > 20) {
    memset(out.bytes, 0, sizeof out.bytes);
    return false;
  }
  if (!valid) raw = 0;
  uint8_t *b = out.bytes;
  b[0]='S'; b[1]='L'; b[2]=1; b[3]=35; b[4]=valid ? 1 : 4;
  put(b+5, flight, 4); put(b+9, seq, 4); put(b+13, ms, 4);
  put(b+17, 3, 2); b[19]=sensor; put(b+20, uint16_t(raw), 2);
  constexpr uint16_t good=detail::headerCRC(35,1), bad=detail::headerCRC(35,4);
  detail::seal(b,22,valid?good:bad,5);
  return true;
}

namespace detail {
inline bool parseValue(const char *p, int16_t &value, bool &valid) {
  bool missing = strncmp(p, "NA", 2) == 0;
  int32_t raw = 0;
  if (missing) p += 2;
  else {
    bool neg = *p == '-';
    if (neg) ++p;
    uint32_t whole;
    if (!number(p, whole) || whole > 327 || *p++ != '.') return false;
    raw = int32_t(whole) * 100;
    for (int i = 10; i; i /= 10) {
      if (*p < '0' || *p > '9') return false;
      raw += (*p++ - '0') * i;
    }
    if (neg) raw = -raw;
    if (raw < -32768 || raw > 32767) return false;
  }
  if (*p && strcmp(p,"\r\n") && strcmp(p,"\n")) return false;
  value = int16_t(raw);
  valid = !missing;
  return true;
}
inline bool parseLine(const char *line, bool withSeq, uint32_t &seq,
                      int16_t &raw, bool &valid) {
  if (!line || strncmp(line, withSeq ? "SECEP," : "$Temp,", 6)) return false;
  const char *p=line+6;
  if (withSeq) {
    if (!number(p,seq) || strncmp(p,",TEMP,",6)) return false;
    p+=6;
  }
  return parseValue(p,raw,valid);
}
} // namespace detail

// Pass a single NUL-terminated line. Invalid lines clear the output.
inline bool unitJ(const char *line, uint8_t sensor, uint32_t flight,
                  uint32_t ms, Frame &out) {
  memset(out.bytes,0,sizeof out.bytes);
  uint32_t seq;
  int16_t raw;
  bool valid;
  return detail::parseLine(line,true,seq,raw,valid) &&
         temperature(raw,valid,sensor,flight,seq,ms,out);
}
inline bool unitK(const char *line, uint8_t sensor, uint32_t flight,
                  uint32_t seq, uint32_t ms, Frame &out) {
  memset(out.bytes,0,sizeof out.bytes);
  int16_t raw;
  bool valid;
  return detail::parseLine(line,false,seq,raw,valid) &&
         temperature(raw,valid,sensor,flight,seq,ms,out);
}
} // namespace SatellightText

namespace SatellightText {
enum Schema : uint8_t { UnitJ, UnitK };
enum Status : uint8_t { Pending, Sent, BadLine, TooLong, ShortWrite, Buffered, Skipped };
}
#ifdef ARDUINO
#include <Arduino.h>
namespace SatellightText {
// One sender per stream. Binary mode accepts one selected grammar, never guesses.
// Compile-time format choice; the unused branch is eliminated.
template <bool Binary, typename Port>
bool sendTemperature(Port &port, uint32_t seq, int16_t centiC, bool valid,
                     uint32_t ms, uint8_t sensor=18, uint32_t flight=1) {
  if (Binary) {
    Frame f;
    return temperature(centiC,valid,sensor,flight,seq,ms,f) && f.sendTo(port);
  }
  if (port.print("SECEP,") != 6 || !port.print(seq) || port.print(",TEMP,") != 6)
    return false;
  if (!valid) return port.println("NA") == 4;
  const uint16_t mag = centiC < 0 ? uint16_t(-int32_t(centiC)) : uint16_t(centiC);
  if (centiC < 0 && !port.write('-')) return false;
  return port.print(mag/100) && port.write('.') &&
         port.write('0'+mag/10%10) && port.write('0'+mag%10) && port.println()==2;
}

class Link : public Print {
 public:
  Link(Print &port, bool binary, Schema schema, uint8_t sensor = 18,
       uint32_t flight = 1, uint32_t firstSeq = 1)
      : port_(port), binary_(binary), schema_(schema), sensor_(sensor),
        flight_(flight), seq_(firstSeq) {}
  using Print::write;
  Status status() const { return status_; }
  uint32_t errors() const { return errors_; }
  size_t write(uint8_t b) override {
    if (!binary_) {
      if (port_.write(b) != 1) failed_ = true;
      status_ = Pending;
      if (b == '\n') {
        finish(failed_ ? ShortWrite : Sent);
        failed_ = false;
      }
      return 1;
    }
    status_ = Pending;
    if (b != '\n') {
      if (used_ >= sizeof(line_) - 1) overflow_ = true;
      else if (!b || b > 127) failed_ = true;
      else line_[used_++] = char(b);
      return 1;
    }
    if (overflow_) finish(TooLong);
    else if (failed_) finish(BadLine);
    else {
      if (used_ && line_[used_ - 1] == '\r') --used_;
      line_[used_] = 0;
      Frame frame;
      bool ok = schema_ == UnitJ
        ? unitJ(line_, sensor_, flight_, millis(), frame)
        : unitK(line_, sensor_, flight_, seq_, millis(), frame);
      if (!ok) finish(BadLine);
      else {
        ++seq_;
        finish(frame.sendTo(port_) ? Sent : ShortWrite);
      }
    }
    used_ = 0;
    failed_ = overflow_ = false;
    return 1;
  }
 private:
  void finish(Status s) {
    status_ = s;
    if (s != Sent) { ++errors_; setWriteError(); }
  }
  Print &port_;
  const bool binary_;
  const Schema schema_;
  const uint8_t sensor_;
  const uint32_t flight_;
  uint32_t seq_, errors_ = 0;
  char line_[80];
  uint8_t used_ = 0;
  bool overflow_ = false, failed_ = false;
  Status status_ = Pending;
};
} // namespace SatellightText
#endif
