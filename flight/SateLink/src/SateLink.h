#pragma once
#include <Arduino.h>
#include <new>
#include "FastPrint.h"
#include "TemperatureBatch.h"

namespace SateLink {
using namespace SatellightText;
enum Compression { OFF, DELTA };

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
  Print *out_=nullptr, *debug_=nullptr;
  Queue *queue_=nullptr;
  Codec codec_;
  uint32_t flight_=1, next_=1, errors_=0, debugErrors_=0, start_=0;
  uint16_t hz_=0, phase_=0;
  uint8_t sensor_=18, key_=5;
  Schema schema_=UnitJ;
  bool plain_=false, binary_=false, open_=false, skip_=false, failed_=false, timed_=false;
  Status last_=Pending;

  bool beginLine() {
    if (!out_) return false;
    open_=true;
    last_=Pending;
    failed_=skip_=false;
    if (hz_) {
      uint32_t now=millis(), dt=now-start_;
      if (timed_ && dt<1000 && dt*hz_+phase_<1000) skip_=true;
      else {
        phase_=timed_ ? ((dt%1000)*hz_+phase_)%1000 : 0;
        timed_=true;
        start_=now;
      }
    }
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
  template<class T> __attribute__((noinline)) bool routedField(T value) {
    if (!open_ && !beginLine()) return false;
    if (debug_ && !debug_->print(value)) ++debugErrors_;
    if (skip_) return true;
    if (binary_) return codec_.print(value);
    if (!out_->print(value)) failed_=true;
    return !failed_;
  }
  template<class T> bool decimal(T value,int digits) {
    if (plain_) {
      open_=false;
      codec_.println(value,digits);
      return result(codec_.status());
    }
    if (!open_ && !beginLine()) return false;
    if (debug_ && !debug_->println(value,digits)) ++debugErrors_;
    open_=false;
    if (skip_) return result(Skipped);
    if (binary_) {
      codec_.println(value,digits);
      return result(codec_.status());
    }
    return result(out_->println(value,digits) && !failed_ ? Sent:ShortWrite);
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
  template<class Port> bool begin(Port &port,bool binary,Schema schema=UnitJ,uint8_t sensor=18,
             uint32_t flight=1,uint32_t first=1) {
    if (sensor<18 || sensor>20 || open_ || !flush()) return false;
    send_=single<Port>; drain_=nullptr;
    out_=&port; debug_=nullptr; queue_=nullptr;
    plain_=binary; binary_=binary; sensor_=sensor; flight_=flight; next_=first; schema_=schema;
    key_=5; hz_=0; timed_=false; last_=Pending; errors_=debugErrors_=0;
    new (&codec_) Codec(*this,schema,sensor,flight,first);
    return true;
  }
  bool setDebug(Print &usb) {
    if (!out_ || &usb==out_ || open_) return false;
    plain_=false; debug_=&usb;
    return true;
  }
  void disableDebug() { if (!open_) { debug_=nullptr; plain_=binary_ && !hz_; } }
  bool setSampleRate(uint16_t hz) {
    if (!out_ || open_ || hz>1000) return false;
    plain_=binary_ && !hz && !debug_; hz_=hz; timed_=false; return true;
  }
  bool setKeyframeInterval(uint8_t n) {
    if (n<1 || n>32 || open_ || !flush()) return false;
    key_=n; return true;
  }
  // Configure before sending. Storage is linked only when this option is used.
  bool setCompression(Compression mode,uint16_t maxWaitMs=500) {
    if (!out_ || open_ || last_!=Pending || (mode!=OFF && mode!=DELTA)) return false;
    if (mode==OFF) { if(queue_) send_=single<Print>; queue_=nullptr; drain_=nullptr; return true; }
    if (!binary_) return false;
    alignas(Queue) static uint8_t storage[sizeof(Queue)];
    send_=queued; drain_=drain;
    queue_=new (storage) Queue(sensor_,flight_,next_,maxWaitMs);
    return true;
  }
  bool poll() { return !drain_ || drain_(*this,false); }
  bool flush() { return !open_ && (!drain_ || drain_(*this,true)); }
  Status status() const { return open_?Pending:last_; }
  uint32_t errors() const { return errors_; }
  uint32_t debugErrors() const { return debugErrors_; }

  bool print(const char *s) { return s && field(s); }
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
