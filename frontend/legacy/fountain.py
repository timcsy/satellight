"""Systematic GF(256) fountain, fixed or interleaved sliding equations."""

import math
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


def sliding_symbol(f):
    if f.flags != 1 or not 18 <= len(f.payload) <= 125:
        raise ValueError("sliding symbol")
    group = int.from_bytes(f.payload[:3], "little")
    start, row, count = f.payload[3:6]
    if count > 192 or start >= (count or 192) or (not count and row):
        raise ValueError("sliding dimension")
    return (f.flight_id, group, 237), start, count, f.payload[6:], row


def layered_symbol(f):
    if f.flags != 1 or not 18 <= len(f.payload) <= 125:
        raise ValueError("layered symbol")
    group = int.from_bytes(f.payload[:3], "little")
    start, row, count = f.payload[3:6]
    local = bool(count and row < 128)
    if local:
        if count > 8 or start % 8 or start + count > 192 or (row > 15 and row not in (16,17,20,21)) or row == 3:
            raise ValueError("local row")
    elif count:
        if count > 192 or start >= count or start % 16 or not 128 <= row <= 131:
            raise ValueError("cross row")
    elif start >= 192 or row:
        raise ValueError("source")
    return (f.flight_id, group, 238), start, count, f.payload[6:], row & 127, local


class Generation:
    def __init__(self, width=16):
        self.width = width
        self.pivots = {}
        self.count = 0
        self.minimum = 0
        self.direct = set()
        self.emitted = set()

    def add(self, row, count, body, seed=None, local=False):
        if local:
            if self.count and row + count > self.count:
                raise ValueError("local extent")
            self.minimum = max(self.minimum, row + count)
            coefficients = bytes(row) + bytes(factors(seed, count))
        elif count:
            if count < self.minimum:
                raise ValueError("cross extent")
            if self.count not in (0, count) or any(i >= count for i in self.direct):
                raise ValueError("group size")
            self.count = count
            if seed is None:
                coefficients = bytes(factors(row, count))
            else:
                stride = (count + 15) // 16
                while math.gcd(stride, count) != 1:
                    stride += 1
                coefficients = bytearray(count)
                for j, a in enumerate(factors(seed, min(count, 16))):
                    coefficients[((row + j) * stride) % count] = a
                coefficients = bytes(coefficients)
        else:
            if self.count and row >= self.count:
                raise ValueError("source index")
            self.direct.add(row)
            coefficients = bytes(row) + b"\x01"
        data = coefficients.ljust(self.width, b"\0") + body.ljust(119, b"\0")
        for i in sorted(self.pivots):
            if data[i]:
                data = xor(data, self.pivots[i].translate(TABLE[data[i]]))
        if not any(data[: self.width]):
            if any(data):
                raise ValueError("conflicting symbol")
            return []
        i = next(j for j in range(self.width) if data[j])
        data = data.translate(TABLE[TABLE[data[i]].index(1)])
        for j, old in self.pivots.items():
            if old[i]:
                self.pivots[j] = xor(old, data.translate(TABLE[old[i]]))
        self.pivots[i] = data
        out = []
        for j, v in self.pivots.items():
            if j not in self.emitted and sum(v[: self.width]) == 1:
                self.emitted.add(j)
                out.append((j, v[self.width :]))
        return out


def xor(a, b):
    return (int.from_bytes(a, "little") ^ int.from_bytes(b, "little")).to_bytes(
        len(a), "little"
    )
