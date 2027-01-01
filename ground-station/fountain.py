"""Systematic GF(256) fountain, at most 16 pivots per generation."""

import struct


def multiply(a, b):
    v = 0
    while b:
        if b & 1:
            v ^= a
        a = (a << 1) ^ (285 if a & 128 else 0)
        b >>= 1
    return v


TABLE = [bytes(multiply(a, b) for b in range(256)) for a in range(256)]


def factors(row, count):
    state = ((row + 1) * 2654435761) & 0xFFFFFFFF
    for _ in range(count):
        state = (state * 1664525 + 1013904223) & 0xFFFFFFFF
        yield state >> 24 or 1


def symbol(f):
    if f.flags != 1 or not 18 <= len(f.payload) <= 125:
        raise ValueError("symbol")
    group, row, count = struct.unpack_from("<IBB", f.payload)
    if count > 16 or (not count and row >= 16):
        raise ValueError("dimension")
    return (f.flight_id, group), row, count, f.payload[6:]


class Generation:
    def __init__(self):
        self.pivots = {}
        self.count = 0
        self.direct = set()
        self.emitted = set()

    def add(self, row, count, body):
        if count:
            if self.count not in (0, count) or any(i >= count for i in self.direct):
                raise ValueError("group size")
            self.count = count
            coefficients = bytes(factors(row, count))
        else:
            if self.count and row >= self.count:
                raise ValueError("source index")
            self.direct.add(row)
            coefficients = bytes(row) + b"\x01"
        data = coefficients.ljust(16, b"\0") + body.ljust(119, b"\0")
        for i in sorted(self.pivots):
            if data[i]:
                data = xor(data, self.pivots[i].translate(TABLE[data[i]]))
        if not any(data[:16]):
            if any(data):
                raise ValueError("conflicting symbol")
            return []
        i = next(j for j in range(16) if data[j])
        data = data.translate(TABLE[TABLE[data[i]].index(1)])
        for j, old in self.pivots.items():
            if old[i]:
                self.pivots[j] = xor(old, data.translate(TABLE[old[i]]))
        self.pivots[i] = data
        out = []
        for j, v in self.pivots.items():
            if j not in self.emitted and sum(v[:16]) == 1:
                self.emitted.add(j)
                out.append((j, v[16:]))
        return out


def xor(a, b):
    return (int.from_bytes(a, "little") ^ int.from_bytes(b, "little")).to_bytes(
        len(a), "little"
    )
