# WarmRoute 50-Night Simulation Benchmark

> **Note:** All results below are from **synthetic simulation** (50 seeded Delhi nights, 20-60 pins per night over 8 hours, 15-min rolling steps, 4 vans, 4 shelters with 100 total beds, precomputed OSRM/OSM Delhi road travel-time matrix with straight-line x 1.3 fallback). Not real-world measurements.

| Metric | Greedy Baseline | OR-Tools PDP Solver |
|---|---:|---:|
| Mean wait to pickup (min) | 22.5 | 36.5 |
| Mean night worst wait (min) | 104.5 | 205.2 |
| Max worst wait across 50 nights (min) | 438.0 | 444.0 |
| Avg people unserved by 6 AM (per night) | 5.68 | 14.86 |
| Total people unserved across 50 nights | 284 | 743 |
| Avg distance driven per night (km) | 388.2 | 214.8 |
