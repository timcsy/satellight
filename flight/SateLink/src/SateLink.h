#pragma once
#include <Arduino.h>
#include <new>
#include "FastPrint.h"
#include "TemperatureBatch.h"
#include "SensorStream.h"
#include "Downlink.h"
#include "RecoveryLink.h"

namespace SateLink {
using namespace SatellightText;

// A single bound channel. Use FastPrint directly for custom/multiple streams.
class Channel {
  struct Route {
    Status submit(Channel &link, const Reading &s) {
      return link.send_(link,s);
    }
  };
  using Codec = FastPrint<Channel,Route>;
  struct Queue {
    uint32_t seq;
    TemperatureBatch<32> batch;
    Queue(uint8_t id,uint32_t flight,uint32_t first,uint16_t ms)
      :seq(first),batch(id,flight,seq,ms){}
    Status push(Channel &link,const Reading &s) {
      if (!batch.add(*link.out_,s.ms,s.centiC,s.valid)) return ShortWrite;
      if (batch.pending()>=link.key_ && !batch.flush(*link.out_)) return ShortWrite;
      return batch.pending()?Buffered:Sent;
    }
  };
  using Send = Status (*)(Channel &, const Reading &);
  Send send_=nullptr;
  using Drain = bool (*)(Channel &,bool);
  Drain drain_=nullptr;
  static bool drain(Channel &link,bool force) {
    auto &batch=link.queue_->batch;
    if (!batch.pending()) return true;
    bool ok=force ? batch.flush(*link.out_) : batch.poll(*link.out_,millis());
    if (!ok) return link.result(ShortWrite);
    if (!batch.pending()) link.last_=Sent;
    return true;
  }
  template<class Port> static auto writer(Port &port,int)
      -> decltype(port.write((const uint8_t *)nullptr,size_t(0)),port) { return port; }
  static Print &writer(Print &port,long) { return port; }
  template<class Port> static Status single(Channel &link,const Reading &r) {
    return Immediate().submit(writer(*static_cast<Port *>(link.out_),0),r);
  }
  static Status queued(Channel &link,const Reading &r) {
    return link.queue_->push(link,r);
  }
  // Link floating-point text conversion only for a text or debug port.
  using DecimalWriter = size_t (*)(Print &, double, int);
  DecimalWriter decimalWriter_=nullptr;
  static size_t writeDecimal(Print &port, double value, int digits) {
    return port.println(value,digits);
  }
  Print *out_=nullptr, *debug_=nullptr;
  Queue *queue_=nullptr;
  Codec codec_;
  uint32_t flight_=1, next_=1, errors_=0, debugErrors_=0;
  struct RateGate {
    uint32_t start;
    uint16_t hz, phase;
    bool timed;
    bool accept(uint32_t now) {
      uint32_t dt=now-start;
      if (timed) {
        // Keep the fractional remainder. Normal sampling needs no division.
        if (dt<1000) {
          uint32_t ticks=dt*hz+phase;
          if (ticks<1000) return false;
          phase=ticks<2000 ? ticks-1000 : ticks%1000;
        } else {
          phase=((dt%1000)*hz+phase)%1000;
        }
      }
      timed=true;
      start=now;
      return true;
    }
  };
  using Gate=bool (*)();
  Gate accept_=nullptr;
  uint8_t sensor_=18, key_=5;
  Schema schema_=UnitJ;
  bool plain_=false, binary_=false, open_=false, skip_=false, failed_=false;
  Status last_=Pending;

  bool beginLine() {
    if (!out_) return false;
    open_=true;
    last_=Pending;
    failed_=false;
    skip_=accept_ && !accept_();
    return true;
  }
  bool result(Status s) {
    last_=s;
    if (s==ShortWrite || s==BadLine || s==TooLong) { ++errors_; return false; }
    return true;
  }
  template<class T> inline __attribute__((always_inline)) bool field(T value) {
    if (plain_) {
      open_=true;
      return codec_.print(value);
    }
    return routedField(value);
  }
  template<class T> static bool text(Print &port,T v) { return port.print(v)!=0; }
#ifdef __AVR__
  // Arduino Print divides a 32-bit value by ten for each digit. Keep the
  // common small sequence case in 16 bits, preserving larger values.
  static bool text(Print &port,unsigned long v) {
    if (v>UINT16_MAX) return port.print(v)!=0;
    uint16_t n=uint16_t(v);
    uint8_t digits[5], pos=5;
    do {
      digits[--pos]='0'+n%10;
      n/=10;
    } while (n);
    return port.write(digits+pos,5-pos)==size_t(5-pos);
  }
#endif
  template<class T> __attribute__((noinline)) bool routedField(T value) {
    if (!open_ && !beginLine()) return false;
    if (debug_ && !text(*debug_,value)) ++debugErrors_;
    if (skip_) return true;
    if (binary_) return codec_.print(value);
    if (!text(*out_,value)) failed_=true;
    return !failed_;
  }
  template<class T> bool decimal(T value,int digits) {
    if (plain_) {
      open_=false;
      codec_.println(value,digits);
      return result(codec_.status());
    }
    if (!open_ && !beginLine()) return false;
    if (debug_ && !decimalWriter_(*debug_,value,digits)) ++debugErrors_;
    open_=false;
    if (skip_) return result(Skipped);
    if (binary_) {
      codec_.println(value,digits);
      return result(codec_.status());
    }
    return result(decimalWriter_(*out_,value,digits) && !failed_ ? Sent:ShortWrite);
  }
  Channel():codec_(*this){}
  Channel(const Channel&)=delete;
  Channel& operator=(const Channel&)=delete;
 public:
  static Channel &instance() {
    static Channel link;
    return link;
  }
  // The sketch owns UART setup. Never change baud or pins on an existing link.
  template<class Port> inline __attribute__((always_inline)) bool begin(Port &port,bool binary,Schema schema=UnitJ,uint8_t sensor=18,
             uint32_t flight=1,uint32_t first=1) {
    if (sensor<18 || sensor>20 || open_ || !flush()) return false;
    send_=single<Port>; drain_=nullptr;
    out_=&port; debug_=nullptr; queue_=nullptr;
    decimalWriter_=binary ? nullptr : writeDecimal;
    plain_=binary; binary_=binary; sensor_=sensor; flight_=flight; next_=first; schema_=schema;
    key_=5; accept_=nullptr; last_=Pending; errors_=debugErrors_=0;
    new (&codec_) Codec(*this,schema,sensor,flight,first);
    return true;
  }
  bool setDebug(Print &usb) {
    if (!out_ || &usb==out_ || open_) return false;
    decimalWriter_=writeDecimal; plain_=false; debug_=&usb;
    return true;
  }
  void disableDebug() { if (!open_) { debug_=nullptr; plain_=binary_ && !accept_; } }
  bool setSampleRate(uint16_t hz) {
    if (!out_ || open_ || hz>1000) return false;
    static RateGate gate;
    gate={0,hz,0,false};
    accept_=nullptr;
    if (hz) accept_=[](){return gate.accept(millis());};
    plain_=binary_ && !hz && !debug_;
    return true;
  }
  bool setKeyframeInterval(uint8_t n) {
    if (n<1 || n>32 || open_ || !flush()) return false;
    key_=n; return true;
  }
  // Configure before sending. Storage is linked only when this option is used.
  inline __attribute__((always_inline)) bool setCompression(Compression mode,uint16_t maxWaitMs=500) {
    if (!out_ || open_ || last_!=Pending || (mode<OFF || mode>AUTO)) return false;
    if (mode==OFF) { if(queue_) send_=single<Print>; queue_=nullptr; drain_=nullptr; return true; }
    if (!binary_) return false;
    alignas(Queue) static uint8_t storage[sizeof(Queue)];
    send_=queued; drain_=drain;
    queue_=new (storage) Queue(sensor_,flight_,next_,maxWaitMs);
    if (mode==PACKED_DELTA) queue_->batch.setPacking(Packing::First);
    if (mode==DELTA_OF_DELTA) queue_->batch.setPacking(Packing::Second);
    if (mode==AUTO) queue_->batch.setPacking(Packing::Auto);
    return true;
  }
  bool poll() { return !drain_ || drain_(*this,false); }
  bool flush() { return !open_ && (!drain_ || drain_(*this,true)); }
  Status status() const { return open_?Pending:last_; }
  uint32_t errors() const { return errors_; }
  uint32_t debugErrors() const { return debugErrors_; }

  inline __attribute__((always_inline)) bool print(const char *s) { return s && field(s); }
  bool print(unsigned int v) { return field(v); }
  bool print(unsigned long v) { return field(v); }
  bool print(int v) { return field(v); }
  bool print(long v) { return field(v); }
  bool println(float c,int digits=2) { return decimal(c,digits); }
  bool println(double c,int digits=2) { return decimal(c,digits); }
  bool println(int c,int digits=2) { return decimal(double(c),digits); }
  bool println(const char *s) {
    if (!s) return false;
    if (plain_) {
      open_=false;
      codec_.println(s);
      return result(codec_.status());
    }
    if (!open_ && !beginLine()) return false;
    if (debug_ && !debug_->println(s)) ++debugErrors_;
    open_=false;
    if (skip_) return result(Skipped);
    if (binary_) {
      codec_.println(s);
      return result(codec_.status());
    }
    return result(out_->println(s) && !failed_ ? Sent:ShortWrite);
  }
  // Checked classroom formats only. Each call is one complete line.
  bool printf(const char *fmt,uint32_t seq,double c) {
    if (open_ || !fmt || schema_!=UnitJ || strcmp(fmt,"SECEP,%lu,TEMP,%.2f"))
      return result(BadLine);
    print("SECEP,"); print(seq); print(",TEMP,"); return println(c,2);
  }
  bool printf(const char *fmt,double c) {
    if (open_ || !fmt || schema_!=UnitK || strcmp(fmt,"$Temp,%.2f"))
      return result(BadLine);
    print("$Temp,"); return println(c,2);
  }
};
}
using SateLink::DELTA;
static SateLink::Channel &Telemetry=SateLink::Channel::instance();
using SateLink::PACKED_DELTA;
using SateLink::DELTA_OF_DELTA;
using SateLink::AUTO;
