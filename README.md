# WarmRoute

**Cold-wave dispatch and shelter-routing decision support for NGO night patrols.**

> **Safety notice:** WarmRoute is a decision-support tool for patrol coordinators, not an emergency service. For medical emergencies in India, call **112**. All data in this repository and demo is synthetic; no real individuals' details are stored or logged.

## Problem & Users

On freezing winter nights, volunteers find people sleeping outdoors and coordinate shelter transport through chat groups and guesswork. Shelter beds and van seats are limited, and new reports arrive continuously.

| User | View | Purpose |
|---|---|---|
| **Coordinator** | Command view (`?tab=command`) | Civic Daylight / Night Ops map, Coordinator Action Inbox (`GET /agent`), 3-tab dispatch sheet (`Plan & Log` / `Fleet` / `Pins`), live Open-Meteo Delhi min-temp advisory, pulsing urgency pins, animated van routes, and collapsible Demo controls |
| **Volunteer** | Report view (`?tab=report`) | 3 quick-fill presets, Web Speech voice dictation, GPS `"Use GPS"`, searchable/categorized hotspot picker, and "Say-it" report parser (`POST /reports/parse`) with smart fallback |
| **Driver** | Driver view (`?tab=driver&van=V1&lock=1`) | Role-locked single-van view with Next Stop hero card, 1-tap Google Maps directions, collapsed upcoming stops, Crew Brief (`GET /briefing`), and realistic field outcomes (`Picked up`, `Gave Blanket Only`, `Person Not Found`, `Shelter Full`) |
| **Shelter Warden** | Shelter Kiosk (`?tab=shelter&id=S1&lock=1`) | Live bed kiosk (`PATCH /shelters/{id}`) for `-1 Walk-in`, `+1 Bed Freed`, `Mark Full`, and `+5 Overflow Cots`, triggering automatic OR-Tools re-routing |
| **HQ / Ops** | Briefing & AWS view (`?tab=briefing`) | End-of-night coordinator summary, crew briefs, live AWS event/queue telemetry, and embedded architecture diagram |

## Architecture (AWS)

![WarmRoute AWS Architecture](docs/architecture.svg)

```mermaid
flowchart LR
  Web["React + Vite + Leaflet (S3 Website)"] -->|HTTPS JSON| Api["API Gateway HTTP API"]
  Api -->|"GET /state"| StateFn["Lambda: StateFunction"]
  Api -->|"POST /pins, PATCH /pins/{id}"| PinsFn["Lambda: PinsFunction"]
  Api -->|"POST /vehicles/{id}/status"| VehFn["Lambda: VehiclesFunction"]
  Api -->|"PATCH /shelters/{id}"| ShFn["Lambda: SheltersFunction"]
  Api -->|"POST /sim/*"| SimFn["Lambda: SimFunction"]
  Api -->|"POST /reports/parse"| ParseFn["Lambda: ParseFunction"]
  Api -->|"GET /briefing"| BriefFn["Lambda: BriefingFunction"]
  Api -->|"GET /agent, POST /agent/actions/{id}"| AgentFn["Lambda: AgentFunction"]

  ParseFn & AgentFn -->|"Converse API (or Free-Plan fallback)"| Bedrock["Amazon Bedrock (Nova Lite)"]
  StateFn & PinsFn & VehFn & ShFn & SimFn & BriefFn & AgentFn --> DDB[("DynamoDB: warmroute (Streams + TTL)")]
  DDB -->|"Stream (1s batch) / on failure -> SQS DLQ"| SolverFn["Lambda Container: SolverFunction (OR-Tools PDP)"]
  SolverFn -->|"WarmRoutePlanUpdated"| EB["EventBridge: warmroute-dispatch-bus"]
  EB -->|"Rule"| BriefFn & AgentFn
  SolverFn & AgentFn -->|"Urgent alerts"| SNS["SNS: warmroute-critical-alerts"]
  SolverFn -->|"SolveMs metric"| CW["CloudWatch: WarmRoute/Dispatch"]
  S3Data["S3 Data Bucket (travel_matrix.json)"] --> StateFn & PinsFn & ParseFn & SolverFn & BriefFn & AgentFn
```

## Repository Layout

- `docs/` — [Technical specification](docs/SPEC.md), [build report](docs/Night%20Patrol%20Winter%20Hacks%20Build%20Report.md), and [AWS architecture diagram](docs/architecture.svg)
- `data/` — Synthetic Delhi config, 40 hotspots with Hindi/Hinglish aliases, 4 shelters, 4 vans, and precomputed `44x44` road travel matrix (`data/travel_matrix.json`, source `osrm_osm_delhi_road`)
- `scripts/` — Delhi road matrix builder (`scripts/build_travel_matrix.py`)
- `solver/` — Pure-Python two-stage solver (CP-SAT shelter assignment + OR-Tools PDP routing), greedy baseline, template-based explanations, `TravelMatrix` lookup, unit tests, and Lambda container `Dockerfile`
- `api/` — Python 3.12 AWS Lambda handlers (`state.py`, `pins.py`, `vehicles.py`, `shelters.py`, `sim.py`, `parse.py`, `briefing.py`, `agent.py`, `solver_handler.py`), `eval_parse.py`, and unit tests
- `sim/` — Discrete-time synthetic night simulator (`step_minutes=15`) and parallelized 50-night benchmark (`sim/benchmark.py`, `sim/results.md`)
- `eval/` — 30-message Hindi/Hinglish/English evaluation dataset (`eval/messages.jsonl`)
- `web/` — React 18 + Vite + TypeScript (strict) + Tailwind + Leaflet + Zod frontend (`web/DESIGN.md`)
- `infra/` — AWS SAM template (`infra/template.yaml`)

## Local Development & Tests

```bash
# Python tests (solver, greedy baseline, explanations, API handlers, parse validation)
.venv/bin/pytest -v

# 50-night synthetic benchmark (greedy vs OR-Tools PDP)
PYTHONPATH=. .venv/bin/python sim/benchmark.py

# Frontend typecheck & production build
npm --prefix web run build
```

## AWS Deployment (SAM)

```bash
sam build --template infra/template.yaml --use-container
sam deploy --stack-name warmroute --resolve-s3 --capabilities CAPABILITY_IAM --resolve-image-repos
```

## 50-Night Simulation Benchmark

> All benchmark numbers are from **synthetic simulation** (50 seeded Delhi nights, 20–60 pins over 8 hours, 15-min rolling steps, 4 vans, 4 shelters with 100 total beds, precomputed OSRM/OSM Delhi road travel-time matrix with straight-line × 1.3 fallback). Not real-world measurements.

| Metric | Greedy Baseline | OR-Tools PDP Solver |
|---|---:|---:|
| Mean wait to pickup (min) | 22.5 | 36.5 |
| Mean night worst wait (min) | 104.5 | 205.2 |
| Max worst wait across 50 nights (min) | 438.0 | 444.0 |
| Avg people unserved by 6 AM (per night) | 5.68 | 14.86 |
| Total people unserved across 50 nights | 284 | 743 |
| Avg distance driven per night (km) | 388.2 | 214.8 |

OR-Tools PDP cuts average distance driven per night by **44.7%** (`214.8 km` vs `388.2 km`) by batching multiple pickups onto shelter-bound routes, whereas greedy achieves lower mean wait (`22.5` vs `36.5` min) and fewer unserved (`284` vs `743`) by dispatching one immediate pickup per cycle within each 15-minute step.

## Live Deployment (AWS `us-east-1`)

- **Web App (S3 Static Website):** http://warmroute-warmroutewebbucket-oqwplgc9i1a9.s3-website-us-east-1.amazonaws.com
- **HTTP API:** https://i0nlwsrqfa.execute-api.us-east-1.amazonaws.com
- **DynamoDB Table:** `warmroute` (Streams enabled, 24h TTL on pins, `1s` stream batching)
- **S3 Data Bucket:** `warmroute-warmroutedatabucket-fwaahlyglxjr` (hosts `data/travel_matrix.json`, source `osrm_osm_delhi_road`)
- **EventBridge Bus & Briefing:** `warmroute-dispatch-bus` (`WarmRoutePlanUpdated` -> `BriefingFunction` -> `GET /briefing`)
- **Resilience & Observability:** SQS DLQ `warmroute-solver-dlq`, SNS topic `warmroute-critical-alerts`, CloudWatch namespace `WarmRoute/Dispatch` (`SolveMs`)
- **Verified Live Re-plan Latency:** `3.48s` end-to-end (`POST /pins` -> DynamoDB Stream -> OR-Tools container Lambda -> `GET /state?since=`)

> Note: Account `575900358663` runs on the AWS Free Plan where Amazon Bedrock (`Operation not allowed` / `NOT_AUTHORIZED`) and CloudFront require paid-plan or verification unlock. `POST /reports/parse` automatically parses Hinglish/English fallback field hints and falls back cleanly to the manual form when Bedrock access is unavailable.

## Known Limits

- Travel times use a precomputed `44x44` OSM/OSRM Delhi road matrix (`data/travel_matrix.json`) for hotspots and shelters with straight-line haversine distance × 1.3 at 25 km/h fallback (no live traffic feed).
- All hotspots, shelters, vehicles, and patrol pins are synthetic Delhi demonstration data.
- Say-it reporting (`POST /reports/parse`) falls back cleanly to deterministic Hinglish/English hints + the manual form when Amazon Bedrock model access is unavailable on Free Plan.
