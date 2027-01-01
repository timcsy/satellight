"""Summarize paired trials without pooling fixed and randomized cutoffs."""

from pathlib import Path
import csv
from statistics import mean
import sys


def summarize(root):
    def read(path):
        with path.open() as handle:
            return list(csv.DictReader(handle))

    cuts = read(root / "permanent/cuts.csv")
    assert len(cuts) == 506
    fixed = [r for r in cuts if int(r["seed"]) < 100]
    random = [r for r in cuts if int(r["seed"]) >= 100]
    groups = {"fixed": fixed, "random": random}
    for field, values in [("rate", [384, 768, 1536]), ("loss", [0, 10, 20, 30])]:
        for value in values:
            groups[f"{field}-{value}"] = [r for r in random if int(r[field]) == value]
    for cut in sorted({int(r["start_s"]) for r in fixed}):
        groups[f"cut-{cut}"] = [r for r in fixed if int(r["start_s"]) == cut]
    groups["temporary"] = read(root / "long/metrics.csv")
    with (root / "comparison.csv").open("w") as file:
        writer = None
        for name, entries in groups.items():
            for m in ("1783", "5879"):
                rows = [r for r in entries if r["mode"] == m]
                assert len(rows) * 2 == len(entries)
                result = dict(group=name, mode=m, n=len(rows))
                for field in (
                    "bins",
                    "outline",
                    "marker",
                    "event_pct",
                    "full",
                    "core",
                    "gps_before",
                    "gps_display_pct",
                    "eff_pct",
                    "tx_B",
                    "repeated_B",
                    "packets",
                    "duplicate",
                    "sd_reads",
                ):
                    result[field] = (
                        round(mean(float(r[field]) for r in rows), 4)
                        if field in rows[0]
                        else ""
                    )
                for h in (16, 32):
                    result[f"tx_cost_{h}"] = round(
                        mean(int(r["tx_B"]) + h * int(r["packets"]) for r in rows), 2
                    )
                if writer is None:
                    writer = csv.DictWriter(file, fieldnames=result)
                    writer.writeheader()
                writer.writerow(result)


if __name__ == "__main__":
    summarize(Path(sys.argv[1]))
