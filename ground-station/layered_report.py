"""Matched comparisons for event protection, including the delay control."""

import csv
import sys
from pathlib import Path
from statistics import mean

from sliding_report import KEYS, SCENARIO

TARGETS = KEYS[:3]
MEASURES = (*TARGETS, "critical_pct", *KEYS[3:])


def summarize(root):
    output = []
    for dataset in ("random", "holdout", "long", "tail"):
        with (root / dataset / "metrics.csv").open() as file:
            rows = list(csv.DictReader(file))
        assert len(rows) == {"long": 576, "tail": 96}.get(dataset, 640)
        trials = list(zip(*(rows[i::4] for i in range(4)), strict=True))
        for group in trials:
            assert [r["mode"] for r in group] == ["247", "759", "3831", "1783"]
            a = group[0]
            assert all(all(a[k] == b[k] for k in SCENARIO) for b in group)
            assert a["reverse"] == "100" and int(a["start_s"]) + int(a["gap"]) <= 240
        bands = (
            [(61, 130), (61, 90), (91, 110), (111, 130)]
            if dataset == "long"
            else [(1, 110), (1, 60), (61, 110)]
        )
        if dataset == "tail":
            bands = [(50, 110), (50, 50), (80, 80), (110, 110)]
        for low, high in bands:
            subset = [group for group in trials if low <= int(group[0]["gap"]) <= high]
            for i in range(3):
                pairs = [(group[i], group[-1]) for group in subset]
                strict = sum(
                    all(float(b[k]) > float(a[k]) for k in TARGETS) for a, b in pairs
                )
                for k in MEASURES:
                    x, y = zip(*[(float(a[k]), float(b[k])) for a, b in pairs])
                    output.append(
                        {
                            "dataset": dataset,
                            "seconds": f"{low}-{high}",
                            "baseline": pairs[0][0]["mode"],
                            "metric": k,
                            "n": len(pairs),
                            "old": round(mean(x), 4),
                            "layered": round(mean(y), 4),
                            "higher": sum(j > i for i, j in zip(x, y)),
                            "lower": sum(j < i for i, j in zip(x, y)),
                            "all_three_higher": strict,
                        }
                    )
    with (root / "comparison.csv").open("w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=output[0])
        writer.writeheader()
        writer.writerows(output)


if __name__ == "__main__":
    summarize(Path(sys.argv[1]))
