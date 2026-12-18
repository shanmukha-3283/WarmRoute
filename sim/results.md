# WarmRoute 50-Night Simulation Benchmark

> **Note:** All results below are from **synthetic simulation** (50 seeded Delhi nights, 20-60 pins per night over 8 hours, 4 vans, 4 shelters with 100 total beds, straight-line x 1.3 travel times at 25 km/h). Not real-world measurements.

| Metric | Greedy Baseline | OR-Tools PDP Solver |
|---|---:|---:|
| Mean wait to pickup (min) | 39.9 | 50.9 |
| Mean night worst wait (min) | 193.7 | 204.0 |
| Max worst wait across 50 nights (min) | 466.0 | 395.0 |
| Avg people unserved by 6 AM (per night) | 6.00 | 7.82 |
| Total people unserved across 50 nights | 300 | 391 |
| Avg distance driven per night (km) | 310.4 | 202.5 |
