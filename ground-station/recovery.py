"""Rebuild scientific history separately from the most recent dashboard values."""

import csv
import struct
from binascii import crc_hqx
from collections import Counter

import fountain
import sensor_stream as ss
from receiver import HEADER, SYNC, Frame

COPY, PARITY, REPORT = 229, 230, 231
INVENTORY, SELECT, HISTORICAL = 232, 233, 234
BLIND = 235
FOUNTAIN = 236
SLIDING = 237
LAYERED = 238
EVENT = 239
MASK = 0xFFFFFFFF


def wire(f):
    b = (
        HEADER.pack(
            SYNC,
            1,
            f.kind,
            f.flags,
            f.flight_id,
            f.sequence,
            f.uptime_ms,
            len(f.payload),
        )
        + f.payload
    )
    return b + struct.pack("<H", crc_hqx(b[2:], 65535))


def checked(b, flight):
    if not 21 <= len(b) <= 150:
        raise ValueError("length")
    sync, ver, k, q, f, s, t, n = HEADER.unpack_from(b)
    if (sync, ver, f, n) != (SYNC, 1, flight, len(b) - 21) or k in (PARITY, REPORT):
        raise ValueError("header")
    if crc_hqx(b[2:-2], 65535) != int.from_bytes(b[-2:], "little"):
        raise ValueError("crc")
    return Frame(k, q, f, s, t, bytes(b[19:-2]))


def unwrap(f):
    if f.kind in (HISTORICAL, BLIND):
        return Frame(
            ss.TYPE, f.flags, f.flight_id, f.sequence, f.uptime_ms, f.payload
        ), ("arq" if f.kind == HISTORICAL else "simplex")
    if f.kind != COPY:
        return f, "live"
    if f.flags != 1 or not f.payload or f.payload[0] not in (1, 2, 3, 4):
        raise ValueError("copy")
    body = f.payload[1:]
    if f.payload[0] == 4:
        body = struct.pack("<2sBBBI", SYNC, 1, ss.TYPE, 1, f.flight_id) + body
    original = checked(body, f.flight_id)
    if original.kind == COPY or (f.payload[0] == 2 and original.kind != ss.TYPE):
        raise ValueError("recursive copy")
    if f.payload[0] in (3, 4):
        if not is_gps(original) or (f.uptime_ms - original.uptime_ms) & MASK > 1000:
            raise ValueError("invalid fast GPS copy")
        return original, "gps_copy"
    return original, ("redundant" if f.payload[0] == 1 else "replay")


def is_gps(f):
    return f.kind == 32 or (f.kind == ss.TYPE and f.payload[:1] == b"\x01")


def repair(parity, index):
    if (
        parity.flags != 1
        or not 22 <= len(parity.payload) <= 151
        or parity.payload[0] not in (6, 10, 12)
    ):
        raise ValueError("parity")
    x = bytearray(parity.payload[1:])
    missing = []
    for i in range(parity.payload[0], 0, -1):
        seq = (parity.sequence - i) & MASK
        f = index.get((parity.flight_id, seq))
        if f is None:
            missing.append(seq)
            continue
        b = wire(f)
        if len(b) > len(x) or f.kind == PARITY:
            raise ValueError("bad group")
        for j, v in enumerate(b):
            x[j] ^= v
    if len(missing) != 1:
        return None
    n = 21 + int.from_bytes(x[17:19], "little")
    if any(x[n:]):
        raise ValueError("padding")
    f = checked(x[:n], parity.flight_id)
    if f.sequence != missing[0]:
        raise ValueError("sequence")
    return f


def decode_symbols(groups, packet):
    if packet.kind == LAYERED and len(packet.payload) >= 6 and packet.payload[4] & 64:
        p = packet.payload
        row = p[4] ^ 64
        if not p[5] or row & 1 or not 30 <= len(p) <= 124 or len(p) % 2:
            raise ValueError("paired repair")
        n = (len(p) - 6) // 2
        for i in range(2):
            data = p[:4] + bytes([row + i, p[5]]) + p[6 + i * n : 6 + (i + 1) * n]
            yield from decode_one(
                groups,
                Frame(
                    packet.kind,
                    packet.flags,
                    packet.flight_id,
                    packet.sequence,
                    packet.uptime_ms,
                    data,
                ),
            )
        return
    yield from decode_one(groups, packet)


def decode_one(groups, packet):
    if packet.kind == LAYERED:
        key, *args = fountain.layered_symbol(packet)
    elif packet.kind == SLIDING:
        key, *args = fountain.sliding_symbol(packet)
    else:
        key, *args = fountain.symbol(packet)
    if key not in groups:
        if len(groups) >= 256:
            del groups[next(iter(groups))]
        groups[key] = fountain.Generation(
            192 if packet.kind in (SLIDING, LAYERED) else 16
        )
    g = groups[key]
    for j, data in g.add(*args):
        n = 12 + int.from_bytes(data[8:10], "little")
        if n > 119 or any(data[n:]):
            raise ValueError("symbol padding")
        prefix = struct.pack("<2sBBBI", SYNC, 1, ss.TYPE, 1, packet.flight_id)
        f = checked(prefix + data[:n], packet.flight_id)
        if f.payload[:1] not in (b"\x04", b"\x05"):
            raise ValueError("sensor")
        ss.unpack(f.payload, f.uptime_ms)
        yield f, ("systematic" if j in g.direct else "fountain")


def rebuild(frames):
    index = {}
    stats = Counter()
    for f in frames:
        key = (f.flight_id, f.sequence)
        if key in index:
            stats["duplicate" if f == index[key] else "conflict"] += 1
            continue
        index[key] = f
    recovered = set()
    for f in list(index.values()):
        if f.kind == PARITY:
            try:
                fixed = repair(f, index)
                if fixed:
                    key = (fixed.flight_id, fixed.sequence)
                    index[key] = fixed
                    recovered.add(key)
                    stats["fec"] += 1
            except ValueError:
                stats["bad_parity"] += 1
    # Prefer a direct observation, then a repair or a redundant copy, then SD.
    records = {}
    origins = {}
    groups = {}

    def observations():
        for key, packet in index.items():
            if packet.kind in (FOUNTAIN, SLIDING, LAYERED):
                try:
                    for item in decode_symbols(groups, packet):
                        stats[item[1]] += 1
                        yield key, packet, item
                except ValueError:
                    stats["malformed"] += 1
            else:
                yield key, packet, None

    for key, packet, decoded in observations():
        if packet.kind in (PARITY, INVENTORY, SELECT, EVENT):
            continue
        try:
            f, mode = decoded or unwrap(packet)
            rank = {
                "live": 0,
                "redundant": 2,
                "gps_copy": 2,
                "replay": 4,
                "arq": 4,
                "simplex": 4,
                "systematic": 4,
                "fountain": 4,
            }[mode] + int(key in recovered)
            if key in recovered:
                mode = "fec+" + mode
            identity = (f.flight_id, f.kind, f.uptime_ms, f.flags, f.payload)
            if identity in records:
                stats["copies"] += 1
                if records[identity][0] <= rank:
                    continue
            if f.kind == ss.TYPE:
                ss.unpack(f.payload, f.uptime_ms)
            records[identity] = (rank, f, mode, packet.sequence)
            origins.setdefault(f.flight_id, f.uptime_ms)
        except ValueError:
            stats["malformed"] += 1

    def order(item):
        _, f, _, _ = item
        return f.flight_id, relative(f.uptime_ms, origins[f.flight_id])

    return sorted(records.values(), key=order), stats


def relative(t, origin):
    return ((t - origin + 2**31) & MASK) - 2**31


def timeline(records):
    rows = []
    origins = {}
    for _, f, how, seq in records:
        if f.kind != ss.TYPE:
            continue
        k, s, batch = ss.unpack(f.payload, f.uptime_ms)
        base = origins.setdefault(f.flight_id, batch[0][0])
        for t, values in batch:
            rows.append(
                (f.flight_id, relative(t, base), k, s, t, f.flags, how, seq, values)
            )
    return sorted(rows)


def from_database(db):
    rows = db.execute(
        "select kind,flags,flight,seq,ms,payload from frames order by rowid"
    )
    return rebuild(Frame(*r) for r in rows)


def reconstructed(db):
    records, _ = from_database(db)
    sequence = Counter()
    result = bytearray()
    for _, f, _, _ in records:
        seq = sequence[f.flight_id]
        result.extend(
            wire(Frame(f.kind, f.flags, f.flight_id, seq, f.uptime_ms, f.payload))
        )
        sequence[f.flight_id] += 1
    return bytes(result)


def export(db, stream):
    records, stats = from_database(db)
    w = csv.writer(stream)
    w.writerow(
        [
            "flight",
            "relative_ms",
            "channel",
            "source",
            "ms",
            "flags",
            "via",
            "wire_seq",
            "v1",
            "v2",
            "v3",
            "v4",
            "v5",
            "v6",
            "v7",
        ]
    )
    for fid, rel, k, s, t, q, how, seq, values in timeline(records):
        w.writerow(
            [
                fid,
                rel,
                ss.SCHEMA[k][0],
                s,
                t,
                q,
                how,
                seq,
                *values,
                *([""] * (7 - len(values))),
            ]
        )
    return stats


class Feedback:
    def __init__(self):
        self.start = None
        self.seq = self.total = 0
        self.flight = None

    def observe(self, f):
        if self.flight != f.flight_id:
            self.flight = f.flight_id
            self.total = 0
        self.total += 21 + len(f.payload)

    def report(self, now):
        if self.start is None:
            self.start = now
        elapsed = now - self.start
        if self.flight is None or elapsed < 2:
            return None
        speed = min(int(self.total / elapsed), 65535)
        self.total = 0
        self.start = now
        self.seq = (self.seq + 1) & MASK
        return wire(
            Frame(
                REPORT,
                1,
                self.flight,
                self.seq,
                int(now * 1000) & MASK,
                struct.pack("<H", speed),
            )
        )


def batch_key(f):
    """Match a received E4 observation even after the radio renumbers its frame."""
    return (
        f.uptime_ms,
        f.payload[0],
        f.payload[1],
        crc_hqx(f.payload + bytes([f.flags]), 65535),
    )


def inventory(f):
    if f.flags != 1 or not f.payload:
        raise ValueError("invalid inventory")
    n = f.payload[0]
    if not 1 <= n <= 20 or len(f.payload) != 9 + 6 * n:
        raise ValueError("inventory length")
    page, start = struct.unpack_from("<II", f.payload, 1)
    keys = []
    for dt, k, s, crc in struct.iter_unpack("<HBBH", f.payload[9:]):
        if k not in ss.SCHEMA or dt > 24000:
            raise ValueError("inventory field")
        keys.append(((start + dt) & MASK, k, s, crc))
    return page, keys


class SelectiveFeedback:
    """Retain recent observations and two-way state separately for each flight."""

    def __init__(self):
        self.seq = 0
        self.pages = {}
        self.seen = {}
        self.index = {}
        self.groups = {}
        self.stats = Counter()

    def _content(self, f):
        if f.kind in (FOUNTAIN, SLIDING, LAYERED):
            for source, _ in decode_symbols(self.groups, f):
                self._content(source)
            return
        if f.kind == INVENTORY:
            page, keys = inventory(f)
            key = f.flight_id, page
            if key in self.pages and self.pages[key][0] != keys:
                raise ValueError("inconsistent inventory")
            self.pages[key] = (keys, None, None, None)
            self.stats["inventories"] += 1
            if len(self.pages) > 16:
                del self.pages[next(iter(self.pages))]
            return
        original, _ = unwrap(f)
        if original.kind == ss.TYPE:
            ss.unpack(original.payload, original.uptime_ms)
            self.seen[(f.flight_id, batch_key(original))] = True
            if len(self.seen) > 32768:
                del self.seen[next(iter(self.seen))]

    def observe(self, f):
        key = f.flight_id, f.sequence
        if key in self.index:
            return
        self.index[key] = f
        try:
            if f.kind != PARITY:
                self._content(f)
            # Also try a parity frame that arrived before the last data member.
            for i in [0] if f.kind == PARITY else range(1, 13):
                parity = self.index.get((f.flight_id, (f.sequence + i) & MASK))
                if (
                    parity
                    and parity.kind == PARITY
                    and parity.payload
                    and i <= parity.payload[0]
                ):
                    fixed = repair(parity, self.index)
                    if fixed:
                        self.index[(fixed.flight_id, fixed.sequence)] = fixed
                        self._content(fixed)
                        self.stats["fec"] += 1
        except ValueError:
            self.stats["malformed"] += 1
        while len(self.index) > 128:
            del self.index[next(iter(self.index))]

    def status(self):
        missing = sum(
            (flight, key) not in self.seen
            for (flight, _), (keys, *_) in self.pages.items()
            for key in keys
        )
        return {
            "pages": len(self.pages),
            "missing": missing,
            "reports": self.stats["reports"],
            "fec": self.stats["fec"],
            "expired": self.stats["expired"],
        }

    def reports(self, now):
        result = []
        for (flight, page), (keys, last, prior, start) in list(self.pages.items()):
            mask = sum(
                1 << i for i, key in enumerate(keys) if (flight, key) not in self.seen
            )
            if last is not None:
                if now - last > 8 or now - start > 180:
                    self.stats["expired"] += 1
                    del self.pages[flight, page]
                    continue
                if mask and now - last < (1.5 if mask != prior else 2):
                    continue
            self.seq = (self.seq + 1) & MASK
            self.stats["reports"] += 1
            result.append(
                wire(
                    Frame(
                        SELECT,
                        1,
                        flight,
                        self.seq,
                        int(now * 1000) & MASK,
                        struct.pack("<II", page, mask),
                    )
                )
            )
            if mask:
                self.pages[flight, page] = (
                    keys,
                    now,
                    mask,
                    now if start is None else start,
                )
            else:
                del self.pages[flight, page]
        return result


def outline(db, buf):
    """Observed raw extrema only. Missing seconds have no inferred values."""
    writer = csv.writer(buf)
    writer.writerow(["flight", "trigger_ms", "event", "offset_s", "channel",
                     "source", "valid_samples", "min_x", "max_x", "min_y",
                     "max_y", "min_z", "max_z"])
    events = {}
    for flight, ms, payload in db.execute(
        "select flight,ms,payload from frames where kind=239 and flags=1 order by rowid"
    ):
        if len(payload) == 5 and payload[0] in (1, 2, 3):
            kind, trigger = struct.unpack("<BI", payload)
            if relative(ms, trigger) >= 0:
                events[flight, trigger, kind] = None
    if not events:
        return
    samples = timeline(from_database(db)[0])
    for flight, trigger, kind in events:
        channels = {4: {}, 5: {}}
        for fid, _, k, source, t, flags, _, _, values in samples:
            sec = relative(t, trigger) // 1000
            if fid == flight and k in channels and -5 <= sec < 15:
                bins = channels[k].setdefault(source, {})
                if flags & 7 == 1:
                    bins.setdefault(sec, []).append(values)
        for k, sources in channels.items():
            for source, bins in (sources or {"": {}}).items():
                for sec in range(-5, 15):
                    batch = bins.get(sec, [])
                    extrema = [v for axis in zip(*batch) for v in (min(axis), max(axis))]
                    writer.writerow([flight, trigger, ("Burst", "Chute", "Impact")[kind-1],
                                     sec, "accel" if k == 4 else "gyro", source,
                                     len(batch), *(extrema or [""] * 6)])
