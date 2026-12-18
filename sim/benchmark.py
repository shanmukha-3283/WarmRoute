"""Run 50 seeded synthetic nights comparing greedy baseline vs OR-Tools solver."""

from __future__ import annotations

import statistics
import sys
from pathlib import Path

from sim.night import NightStats, simulate_night

RESULTS_PATH = Path(__file__).resolve().parent / "results.md"


def _aggregate(rows: list[NightStats]) -> dict[str, float]:
    return {
        "mean_wait": statistics.mean(r.mean_wait_min for r in rows),
        "worst_wait": max(r.worst_wait_min for r in rows),
        "mean_worst_wait": statistics.mean(r.worst_wait_min for r in rows),
        "unserved_total": sum(r.unserved_people for r in rows),
        "unserved_mean": statistics.mean(r.unserved_people for r in rows),
        "km_mean": statistics.mean(r.km_driven for r in rows),
    }


def main() -> int:
    seeds = list(range(1, 51))
    greedy_rows: list[NightStats] = []
    solver_rows: list[NightStats] = []

    for seed in seeds:
        greedy_rows.append(simulate_night(seed, strategy="greedy"))
        solver_rows.append(simulate_night(seed, strategy="solver"))

    g = _aggregate(greedy_rows)
    s = _aggregate(solver_rows)

    md = "\n".join(
        [
            "# WarmRoute 50-Night Simulation Benchmark",
            "",
            "> **Note:** All results below are from **synthetic simulation** (50 seeded Delhi nights, 20-60 pins per night over 8 hours, 4 vans, 4 shelters with 100 total beds, straight-line x 1.3 travel times at 25 km/h). Not real-world measurements.",
            "",
            "| Metric | Greedy Baseline | OR-Tools PDP Solver |",
            "|---|---:|---:|",
            f"| Mean wait to pickup (min) | {g['mean_wait']:.1f} | {s['mean_wait']:.1f} |",
            f"| Mean night worst wait (min) | {g['mean_worst_wait']:.1f} | {s['mean_worst_wait']:.1f} |",
            f"| Max worst wait across 50 nights (min) | {g['worst_wait']:.1f} | {s['worst_wait']:.1f} |",
            f"| Avg people unserved by 6 AM (per night) | {g['unserved_mean']:.2f} | {s['unserved_mean']:.2f} |",
            f"| Total people unserved across 50 nights | {int(g['unserved_total'])} | {int(s['unserved_total'])} |",
            f"| Avg distance driven per night (km) | {g['km_mean']:.1f} | {s['km_mean']:.1f} |",
            "",
        ]
    )
    RESULTS_PATH.write_text(md, encoding="utf-8")
    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
