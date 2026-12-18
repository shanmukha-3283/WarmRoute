# WarmRoute Requirements (Updated Plan)

**Product:** WarmRoute — cold-wave dispatch and shelter-routing decision support for NGO coordinators, volunteers, and van drivers.
**Safety framing:** Decision support only, not an emergency service. For medical emergencies in India, call 112. Synthetic data only; never store real personal details.

## Core & Upgraded Architecture (AWS Free-Plan Compatible)
- **Frontend (`web/`):** React 18, Vite, TypeScript (strict), Tailwind CSS, Leaflet (`react-leaflet`), Zod.
  - **Theme:** Crisp Civic Daylight default (`#F6F8FB` alabaster, `#0F172A` slate ink, `#0284C7` sky-cobalt routes, `#D97706` amber, `#E11D48` crimson, `#059669` emerald) + instant **Night Ops** toggle, using keyless **Esri World Gray Base + Reference** map tiles.
  - **Views:** `Dispatch Map` (floating rail with `Plan` / `Fleet & Beds` / `Pins` click-to-fly + live Open-Meteo Delhi forecast temp advisory), `Volunteer Report` (Say-it + smart fallback + GPS location + hotspot category search), `Driver Card` (Crew Brief + stop actions), `Briefing & AWS` (Coordinator summary + live AWS telemetry + architecture diagram).
- **API (`api/`):** Python 3.12 Lambdas behind API Gateway HTTP API (`GET /state`, `GET /briefing`, `POST /reports/parse`, `POST /pins`, `PATCH /pins/{id}`, `POST /vehicles/{id}/status`, `POST /sim/*`).
- **Event-Driven Solver & Messaging (`infra/template.yaml`):**
  - DynamoDB (`warmroute`, Streams + 24h TTL) -> `SolverFunction` (Docker container image `ortools==9.15.6755`) with **Amazon SQS** Dead-Letter Queue (`WarmRouteSolverDLQ`).
  - `SolverFunction` emits custom **Amazon CloudWatch** metrics (`WarmRoute/Dispatch`), sends critical urgency-3 / unserved overflow notifications to **Amazon SNS** (`WarmRouteAlertTopic`), and publishes `WarmRoutePlanUpdated` events to **Amazon EventBridge** (`WarmRouteEventBus`).
  - `BriefingFunction` subscribes to `WarmRouteEventBus` (and serves `GET /briefing`) to generate <=40-word driver briefs and coordinator summaries (Bedrock Converse primary, deterministic fallback when Bedrock is unauthorized on Free Plan).
- **Routing Data (`data/`, `solver/`, `sim/`):** Precomputed Delhi road-network travel-time matrix (`data/travel_matrix.json`) in **Amazon S3** with straight-line × 1.3 fallback, plus 50-night benchmark (`sim/benchmark.py`).
