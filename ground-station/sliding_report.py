"""Compare paired unknown-outage trials, keeping tuning and holdout separate."""

import csv
import sys
from pathlib import Path
from statistics import mean

KEYS = (
    "gps_display_pct",
    "event_pct",
    "eff_pct",
    "gps_live_pct",
    "gps_final_pct",
    "live_pct",
    "all_pct",
    "tx_B",
    "repeated_B",
    "packets",
    "sd_reads",
)
SCENARIO = ("rate", "seed", "start_s", "loss", "gap", "reverse")


def summarize(root):
    result = []
    for folder in ("random", "holdout"):
        with (root / folder / "metrics.csv").open() as f:
            data = list(csv.DictReader(f))
        assert len(data) == 320
        pairs = list(zip(data[::2], data[1::2]))
        for a, b in pairs:
            assert (a["mode"], b["mode"], a["reverse"]) == ("247", "759", "100")
            assert all(a[k] == b[k] for k in SCENARIO)
            assert int(a["gap"]) + int(a["start_s"]) <= 240
        for low, high in ((1, 110), (1, 30), (31, 60), (61, 90), (91, 110)):
            subset = [(a, b) for a, b in pairs if low <= int(a["gap"]) <= high]
            strict = sum(
                all(float(b[k]) > float(a[k]) for k in KEYS[:3]) for a, b in subset
            )
            for k in KEYS:
                x, y = zip(*[(float(a[k]), float(b[k])) for a, b in subset])
                result.append(
                    {
                        "dataset": folder,
                        "gap": f"{low}-{high}s",
                        "metric": k,
                        "n": len(subset),
                        "baseline": round(mean(x), 3),
                        "sliding": round(mean(y), 3),
                        "higher": sum(j > i for i, j in zip(x, y)),
                        "lower": sum(j < i for i, j in zip(x, y)),
                        "all_three_higher": strict,
                    }
                )
    with (root / "comparison.csv").open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=result[0])
        writer.writeheader()
        writer.writerows(result)


if __name__ == "__main__":
    summarize(Path(sys.argv[1]))
