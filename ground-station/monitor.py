"""V1 monitoring rules. Offsets are relative to the selected record."""

import math
import struct

from telemetry import POWER

BATCH = {16: (1, 12), 48: (1, 24), 64: (1, 5)}


def extract(payload, field):
    kind = field["kind"]
    sensor = field.get("sensor", -1)
    if sensor >= 0:
        if kind in BATCH:
            start, size = BATCH[kind]
            records = [payload[j : j + size] for j in range(start, len(payload), size)]
            payload = next((b for b in reversed(records) if b[0] == sensor), None)
            if payload is None:
                return False, None
            if kind == 16 and (len(payload) < 4 or not payload[3] & 1):
                return True, None
        elif not payload or payload[0] != sensor:
            return False, None
    try:
        raw = struct.unpack_from("<" + field["format"], payload, field["offset"])[0]
        value = raw * field["scale"] + field["bias"]
        return True, value if math.isfinite(value) else None
    except (struct.error, OverflowError):
        return True, None


def apply(dec, frame, cfg, now):
    kind = frame.kind
    valid = dec.fresh.get(str(kind)) == now
    for i, f in enumerate(cfg["fields"]):
        if f["kind"] != kind or f.get("version", 1) != 1:
            continue
        match, value = extract(frame.payload, f)
        if match:
            key = "custom." + str(i)
            dec.values[key] = value if valid else None
            dec.times[key] = now
    if kind == 64 and valid and not dec.sim:
        for i, cal in enumerate(cfg["calibration"]):
            if cal is None:
                continue
            name = "ADC" + str(i)
            if dec.times.get(name) == now:
                dec.values[POWER[i]] = dec.values[name] * cal[0] + cal[1]
                dec.times[POWER[i]] = now
