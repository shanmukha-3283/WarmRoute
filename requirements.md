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

## Phase 3: Role-Locked Simple UI, Realistic Field Loops & Agentic Intelligence (P1 -> P2 -> P3)
- **P1 — Role-Locked Simple UI:**
  - Strip engineering jargon (`Briefing & AWS`, `Surge/Replay/Reset`) behind an optional `Demo / HQ` toggle so drivers, volunteers, and shelter caretakers see focused single-role tools.
  - **Driver (`?tab=driver&van=V1`):** Single giant "Next Stop" hero card, 1-tap Google Maps directions link, collapsed upcoming queue, and simple On-Duty / Break status toggle.
  - **Volunteer (`?tab=report`):** Voice dictation (`Web Speech API`), 3 one-tap situation presets (`Needs Blanket`, `Family / Child`, `Medical — 112 Notice`), and instant GPS nearest-hotspot match.
- **P2 — Realistic Patrol Outcomes & Shelter Caretaker Kiosk:**
  - New `PATCH /shelters/{id}` (`api/shelters.py`) + **Shelter Kiosk (`?tab=shelter`)** allowing shelter wardens to tap `-1 Walk-in`, `+1 Bed Freed`, or `Mark Full`, automatically triggering live OR-Tools re-routing via DynamoDB Streams.
  - Extend `PATCH /pins/{id}` (`api/pins.py`) with `BLANKET_DROPPED` and `NOT_FOUND` patrol outcomes plus driver 1-tap `"Shelter Full"` escalation.
- **P3 — Agentic Coordinator (`api/agent.py` + Action Inbox):**
  - EventBridge + on-demand `AgentFunction` (`GET /agent`, `POST /agent/actions/{id}`) wired to **Amazon Bedrock Converse (`us.amazon.nova-lite-v1:0`)** tool calling with deterministic multi-step rule fallback on AWS Free Plan.
  - **Capabilities:** Duplicate same-hotspot cluster detection, shelter-full recovery guidance, standby van pre-positioning proposals when demand spikes, and blanket-relief dispatch approvals for unserved pins via Coordinator **Action Inbox**.
