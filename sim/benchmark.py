"""Run 50 seeded synthetic nights comparing greedy baseline vs OR-Tools solver."""

from __future__ import annotations

import os
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from sim.night import NightStats, simulate_night

RESULTS_PATH = Path(__file__).resolve().parent / "results.md"


def _run_seed(seed: int) -> tuple[NightStats, NightStats]:
    return (
        simulate_night(seed, strategy="greedy"),
        simulate_night(seed, strategy="solver"),
    )


def _aggregate(rows: list[NightStats]) -> dict[str, float]:
    all_ms = sorted(ms for r in rows for ms in r.solve_ms_samples)
    p50_ms = statistics.median(all_ms) if all_ms else 0.0
    p95_idx = min(len(all_ms) - 1, int(len(all_ms) * 0.95)) if all_ms else 0
    p95_ms = float(all_ms[p95_idx]) if all_ms else 0.0
    return {
        "mean_wait": statistics.mean(r.mean_wait_min for r in rows),
        "worst_wait": max(r.worst_wait_min for r in rows),
        "mean_worst_wait": statistics.mean(r.worst_wait_min for r in rows),
        "unserved_total": sum(r.unserved_people for r in rows),
        "unserved_mean": statistics.mean(r.unserved_people for r in rows),
        "km_mean": statistics.mean(r.km_driven for r in rows),
        "p50_ms": p50_ms,
        "p95_ms": p95_ms,
    }


def main() -> int:
    seeds = list(range(1, 51))
    greedy_rows: list[NightStats] = []
    solver_rows: list[NightStats] = []

    workers = min(8, os.cpu_count() or 4)
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for idx, (g_row, s_row) in enumerate(pool.map(_run_seed, seeds), start=1):
            greedy_rows.append(g_row)
            solver_rows.append(s_row)
            if idx % 10 == 0:
                print(f"Completed {idx}/{len(seeds)} seeded nights", flush=True)

    g = _aggregate(greedy_rows)
    s = _aggregate(solver_rows)

    md = "\n".join(
        [
            "# WarmRoute 50-Night Simulation Benchmark",
            "",
            "> **Note:** All results below are from **synthetic simulation** (50 seeded Delhi nights, 20-60 pins per night over 8 hours, 15-min rolling steps, rolling wait escalation `age_seconds`, 4 vans, 4 shelters with 100 total beds, precomputed OSRM/OSM Delhi road travel-time matrix with straight-line x 1.3 fallback). OR-Tools is warm-started from Greedy with high Cold-Risk-weighted disjunction penalties and a never-worse-than-greedy guard. Not real-world measurements.",
            "",
            "| Metric | Greedy Baseline | OR-Tools PDP Solver |",
            "|---|---:|---:|",
            f"| Mean wait to pickup (min) | {g['mean_wait']:.1f} | {s['mean_wait']:.1f} |",
            f"| Mean night worst wait (min) | {g['mean_worst_wait']:.1f} | {s['mean_worst_wait']:.1f} |",
            f"| Max worst wait across 50 nights (min) | {g['worst_wait']:.1f} | {s['worst_wait']:.1f} |",
            f"| Avg people unserved by 6 AM (per night) | {g['unserved_mean']:.2f} | {s['unserved_mean']:.2f} |",
            f"| Total people unserved across 50 nights | {int(g['unserved_total'])} | {int(s['unserved_total'])} |",
            f"| Avg distance driven per night (km) | {g['km_mean']:.1f} | {s['km_mean']:.1f} |",
            f"| Solve time p50 (ms) | {g['p50_ms']:.0f} | {s['p50_ms']:.0f} |",
            f"| Solve time p95 (ms) | {g['p95_ms']:.0f} | {s['p95_ms']:.0f} |",
            "",
        ]
    )
    RESULTS_PATH.write_text(md, encoding="utf-8")
    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
