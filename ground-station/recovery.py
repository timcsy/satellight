"""Rebuild scientific history separately from the most recent dashboard values."""

import csv
import struct
from binascii import crc_hqx
from collections import Counter

import sensor_stream as ss
from receiver import HEADER, SYNC, Frame

COPY, PARITY, REPORT = 229, 230, 231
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
    if f.kind != COPY:
        return f, "live"
    if f.flags != 1 or not f.payload or f.payload[0] not in (1, 2):
        raise ValueError("copy")
    original = checked(f.payload[1:], f.flight_id)
    if original.kind == COPY or (f.payload[0] == 2 and original.kind != ss.TYPE):
        raise ValueError("recursive copy")
    return original, ("redundant" if f.payload[0] == 1 else "replay")


def repair(parity, index):
    if (
        parity.flags != 1
        or not 22 <= len(parity.payload) <= 151
        or parity.payload[0] != 6
    ):
        raise ValueError("parity")
    x = bytearray(parity.payload[1:])
    missing = []
    for i in range(6, 0, -1):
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
    for key, packet in index.items():
        if packet.kind == PARITY:
            continue
        try:
            f, mode = unwrap(packet)
            rank = {"live": 0, "redundant": 2, "replay": 4}[mode] + int(
                key in recovered
            )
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
        ["flight", "relative_ms", "channel", "source", "ms", "flags", "via", "wire_seq", "v1", "v2", "v3", "v4", "v5", "v6", "v7"]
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
