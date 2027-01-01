import io
import struct
import unittest
from receiver import Receiver


def packet(payload, kind=0x99, flags=1):
    body = struct.pack("<BBBIIIH", 1, kind, flags, 7, 42, 123, len(payload)) + payload
    crc = 65535
    for byte in body:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ (0x1021 if crc & 0x8000 else 0)) & 65535
    return b"SL" + body + struct.pack("<H", crc)


class Tests(unittest.TestCase):
    def test_every_split(self):
        data = bytes(range(256)) * 4
        stream = packet(data) + packet(b"")
        for i in range(len(stream)+1):
            rx = Receiver(io.BytesIO())
            frames = rx.feed(stream[:i]) + rx.feed(stream[i:], eof=True)
            self.assertEqual([f.payload for f in frames], [data, b""])
            self.assertEqual(rx.raw.getvalue(), stream)
            self.assertEqual(rx.types[0x99], 2)

    def test_recovery(self):
        p = packet(b"abc")
        stream = (b"noise" + p[:-1] + bytes([p[-1] ^ 1]) + b"SL\x02" + p[3:]
                  + p[:17] + b"\xff\xff" + p[:17] + b"\x00\x03" + p + p[:8])
        rx = Receiver(io.BytesIO())
        frames = rx.feed(stream) + rx.feed(b"", eof=True)
        self.assertEqual([f.sequence for f in frames], [42])
        self.assertEqual(rx.raw.getvalue(), stream)
        for error in ("version", "length", "crc", "truncated"):
            self.assertGreater(rx.counts[error], 0)

    def test_map(self):
        rx = Receiver(io.BytesIO())
        pos = struct.pack("<IiiiBBH", 0, -230000000, 1200000000, 1234, 1, 8, 125)
        valid, invalid, nofix = rx.feed(packet(pos, 32) + packet(pos, 32, 4)
                                       + packet(bytes(20), 32))
        self.assertEqual(valid.position()["latitude"], -23)
        self.assertEqual(valid.position()["altitude_msl_m"], 12.34)
        self.assertIsNone(invalid.position())
        self.assertIsNone(nofix.position())
