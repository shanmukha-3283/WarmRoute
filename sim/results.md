# WarmRoute 50-Night Simulation Benchmark

> **Note:** All results below are from **synthetic simulation** (50 seeded Delhi nights, 20-60 pins per night over 8 hours, 15-min rolling steps, rolling wait escalation `age_seconds`, 4 vans, 4 shelters with 100 total beds, precomputed OSRM/OSM Delhi road travel-time matrix with straight-line x 1.3 fallback). OR-Tools is warm-started from Greedy with high Cold-Risk-weighted disjunction penalties and a never-worse-than-greedy guard. Not real-world measurements.

| Metric | Greedy Baseline | OR-Tools PDP Solver |
|---|---:|---:|
| Mean wait to pickup (min) | 31.9 | 26.3 |
| Mean night worst wait (min) | 182.2 | 130.3 |
| Max worst wait across 50 nights (min) | 460.0 | 418.0 |
| Avg people unserved by 6 AM (per night) | 10.12 | 4.78 |
| Total people unserved across 50 nights | 506 | 239 |
| Avg distance driven per night (km) | 288.7 | 273.5 |
| Solve time p50 (ms) | 1 | 1011 |
| Solve time p95 (ms) | 3 | 1027 |
