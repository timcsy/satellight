"""Satellight v1 binary stream reader. Feed bytes from a serial port or file."""
from binascii import crc_hqx
from collections import Counter
from dataclasses import dataclass
from struct import Struct

HEADER = Struct("<2sBBBIIIH")
GNSS = Struct("<IiiiBBH")
SYNC = b"SL"


@dataclass(frozen=True)
class Frame:
    kind: int
    flags: int
    flight_id: int
    sequence: int
    uptime_ms: int
    payload: bytes

    def position(self):
        """Return a valid MSL fix only. Preserve invalid samples in payload."""
        if self.kind != 0x20 or len(self.payload) != GNSS.size:
            return None
        utc, lat, lon, alt, fix, sats, hdop = GNSS.unpack(self.payload)
        if not self.flags & 1 or self.flags & 6 or not fix:
            return None
        if abs(lat) > 900000000 or abs(lon) > 1800000000:
            return None
        return dict(utc=utc or None, latitude=lat / 1e7, longitude=lon / 1e7,
                    altitude_msl_m=alt / 100, fix_quality=fix,
                    satellites=sats, hdop=hdop / 100)


class Receiver:
    def __init__(self, raw):
        self.raw = raw
        self.buffer = bytearray()
        self.counts = Counter()
        self.types = Counter()

    def feed(self, data, *, eof=False):
        if data:
            if self.raw.write(data) != len(data):
                raise OSError("Incomplete raw capture")
            self.raw.flush()
        buf = self.buffer
        buf.extend(data)
        frames = []
        while buf:
            start = buf.find(SYNC)
            if start < 0:
                start = len(buf) - int(not eof and buf.endswith(b"S"))
            if start:
                self.counts["discarded_bytes"] += start
                del buf[:start]
            if len(buf) < HEADER.size:
                if eof and buf:
                    self.counts["truncated"] += 1
                    buf.clear()
                break
            _, version, kind, flags, flight, seq, uptime, length = HEADER.unpack_from(buf)
            size = HEADER.size + length + 2
            error = None
            if version != 1:
                error = "version"
            elif length > 1024:
                error = "length"
            elif len(buf) < size:
                if not eof:
                    break
                error = "truncated"
            elif crc_hqx(buf[2:size-2], 0xffff) != int.from_bytes(buf[size-2:size], "little"):
                error = "crc"
            if error:
                self.counts[error] += 1
                del buf[:1]
                continue
            payload = bytes(buf[HEADER.size:size-2])
            frames.append(Frame(kind, flags, flight, seq, uptime, payload))
            self.types[kind] += 1
            del buf[:size]
        return frames
