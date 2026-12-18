# WarmRoute

**Cold-wave dispatch and shelter-routing decision support for NGO night patrols.**

> **Safety notice:** WarmRoute is a decision-support tool for patrol coordinators, not an emergency service. For medical emergencies in India, call **112**. All data in this repository and demo is synthetic; no real individuals' details are stored or logged.

## Problem & Users

On freezing winter nights, volunteers find people sleeping outdoors and coordinate shelter transport through chat groups and guesswork. Shelter beds and van seats are limited, and new reports arrive continuously.

| User | View | Purpose |
|---|---|---|
| **Coordinator** | Command view (laptop) | Live dark-mode map, pulsing urgency pins, animated van routes, shelter bed rings, solver metrics, plain-language re-plan explanations, and Surge/Replay controls |
| **Volunteer** | Report view (phone) | "Say-it" free-text report in Hindi, Hinglish, or English parsed into a confirmed pin (with manual form fallback) |
| **Driver** | Driver view (phone) | Ordered next-stop list with Picked up / Dropped off status actions |

## Architecture (AWS)

```mermaid
flowchart LR
  Web["React + Vite + Leaflet (S3 + CloudFront)"] -->|HTTPS JSON| Api["API Gateway HTTP API"]
  Api -->|"GET /state"| StateFn["Lambda: state"]
  Api -->|"POST /pins, PATCH /pins/{id}"| PinsFn["Lambda: pins"]
  Api -->|"POST /vehicles/{id}/status"| VehFn["Lambda: vehicles"]
  Api -->|"POST /sim/*"| SimFn["Lambda: sim"]
  Api -->|"POST /reports/parse"| ParseFn["Lambda: parse"]

  ParseFn -->|"Converse API (forced tool call)"| Bedrock["Amazon Bedrock"]
  StateFn & PinsFn & VehFn & SimFn --> DDB[("DynamoDB: warmroute (Streams + TTL)")]
  DDB -->|"Stream (PIN#, VEH#, SHELTER#, 2s batch)"| SolverFn["Lambda Container: solver (OR-Tools PDP)"]
  SolverFn -->|"Conditional write on META.lastPlanVersion"| DDB
  S3Data["S3 Static Data Bucket"] --> StateFn & PinsFn & ParseFn & SolverFn
```

## Repository Layout

- `docs/` — [Technical specification](docs/SPEC.md) and [build report](docs/Night%20Patrol%20Winter%20Hacks%20Build%20Report.md)
- `data/` — Synthetic Delhi config, 40 hotspots with Hindi/Hinglish aliases, 4 shelters, 4 vans
- `solver/` — Pure-Python two-stage solver (CP-SAT shelter assignment + OR-Tools PDP routing), greedy baseline, template-based explanations, unit tests, and Lambda container `Dockerfile`
- `api/` — Python 3.12 AWS Lambda handlers, `eval_parse.py`, and unit tests
- `sim/` — Discrete-time synthetic night simulator and 50-night benchmark (`sim/benchmark.py`)
- `eval/` — 30-message Hindi/Hinglish/English evaluation dataset (`eval/messages.jsonl`)
- `web/` — React 18 + Vite + TypeScript (strict) + Tailwind + Leaflet + Zod frontend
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

> All benchmark numbers are from **synthetic simulation** (50 seeded Delhi nights, 20–60 pins over 8 hours, 4 vans, 4 shelters with 100 beds total, straight-line × 1.3 travel times at 25 km/h). Not real-world results.

| Metric | Greedy Baseline | OR-Tools PDP Solver |
|---|---:|---:|
| Mean wait to pickup (min) | 39.9 | 50.9 |
| Mean night worst wait (min) | 193.7 | 204.0 |
| Max worst wait across 50 nights (min) | 466.0 | 395.0 |
| Avg people unserved by 6 AM (per night) | 6.00 | 7.82 |
| Total people unserved across 50 nights | 300 | 391 |
| Avg distance driven per night (km) | 310.4 | 202.5 |

OR-Tools PDP cuts average distance driven per night by **34.8%** (`202.5 km` vs `310.4 km`) and reduces the 50-night max worst wait (`395.0` vs `466.0` min) by batching pickups along routes; greedy achieves slightly lower mean wait because it dispatches one pickup immediately to a shelter every cycle.

## Live Deployment (AWS `us-east-1`)

- **Web App (S3 Static Website):** http://warmroute-warmroutewebbucket-oqwplgc9i1a9.s3-website-us-east-1.amazonaws.com
- **HTTP API:** https://i0nlwsrqfa.execute-api.us-east-1.amazonaws.com
- **DynamoDB Table:** `warmroute` (Streams enabled, 24h TTL on pins, `1s` stream batching)
- **Verified Live Re-plan Latency:** `3.48s` end-to-end (`POST /pins` -> DynamoDB Stream -> OR-Tools container Lambda -> `GET /state?since=`)

> Note: CloudFront and Amazon Bedrock (`authorizationStatus: NOT_AUTHORIZED`) are currently gated by AWS new-account verification/model authorization on this account. The frontend is served directly from S3 static website hosting, and `POST /reports/parse` automatically falls back to the manual form until Bedrock access is enabled.

## Known Limits

- Travel times use straight-line haversine distance × 1.3 at 25 km/h (no live road-traffic matrix).
- All hotspots, shelters, vehicles, and patrol pins are synthetic Delhi demonstration data.
- Say-it reporting (`POST /reports/parse`) requires Amazon Bedrock model access; when unavailable or invalid twice, it falls back cleanly to the manual form.
