"""Compare one isolated virtual serial capture with the supplied byte stream."""
import argparse
from pathlib import Path
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("logs", nargs="+", type=Path,
                        help="One SerialPortRx log or ordered BR segments")
    parser.add_argument("--expected", type=Path,
                        default=Path(__file__).with_name("probe.txt"))
    args = parser.parse_args()
    try:
        expected = args.expected.read_bytes()
        actual = b"".join(path.read_bytes() for path in args.logs)
    except OSError as error:
        print(error, "Windows error", getattr(error, "winerror", None))
        return 2
    print(f"expected={len(expected)} received={len(actual)} bytes")
    if actual == expected and expected:
        print("MATCH: identical bytes, including line endings")
        return 0
    offset = next((i for i, pair in enumerate(zip(expected, actual))
                   if pair[0] != pair[1]), min(len(expected), len(actual)))
    print(f"DIFFER at byte {offset} (zero-based)")
    print("expected", repr(expected[offset:offset+48]))
    print("received", repr(actual[offset:offset+48]))
    return 1


if __name__ == "__main__":
    sys.exit(main())
