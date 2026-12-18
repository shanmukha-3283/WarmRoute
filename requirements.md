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

## Phase 4: HTTPS Hosting, Uber/Rapido Field UX, Precision AI & Step Functions
- **HTTPS Hosting:** Deploy `web/dist` via **AWS Amplify Hosting** (`https://*.amplifyapp.com`) so all views run on TLS HTTPS with full mobile GPS and Voice Mic support.
- **Precision Routing & Live GPS (`data/`, `solver/`, `api/`):**
  - Shelter eligibility tags (`family`, `medical`, `general`) in `data/shelters.json` enforced in OR-Tools CP-SAT shelter assignment (`solver/ortools_pdp.py`) with safe fallback if tagged beds fill.
  - Dynamic **Cold-Exposure Risk Score (`0–100`)** combining temperature stress, wait duration (`age_seconds`), urgency, and vulnerability (`medical`, `child`, `elderly`) to drive solver penalties.
  - Live driver GPS location updates (`POST /vehicles/{id}/location`) feeding van map positions & re-plans.
- **AI & Orchestration Upgrades (`api/`, `mcp_server.py`, `infra/template.yaml`):**
  - **AI Hot-Zone Demand Forecast (`GET /forecast`):** Spatio-temporal cold-risk score (`0–100`) per hotspot combining Open-Meteo temperature/wind, time-of-night weight, and live demand clusters.
  - **Coordinator "What-If" Simulator (`POST /agent/ask`):** Sandboxed `solve_pdp` scenario evaluation + optional LLM/deterministic summary without mutating DynamoDB.
  - **AWS Step Functions + EventBridge Scheduler:** Automated periodic cold-wave escalation workflow (`PatrolEscalationStateMachine` -> SNS alert on aging critical pins).
  - **MCP Tool Server (`mcp_server.py`):** Standard Model Context Protocol server exposing WarmRoute state, forecast, agent, and what-if tools.
- **Uber/Rapido Frontend (`web/`):**
  - **Driver (`?tab=driver`):** Rapido-style `ON DUTY / OFFLINE` pill, live single-van route mini-map, bottom action sheet (`Open Maps`, `Picked Up / Dropped Off`, tucked `Issue` sheet), **1-tap Spoken Route Brief**, and 45s GPS ping.
  - **Volunteer (`?tab=report`):** Interactive map pin-drop (`Locate Me`), live duplicate-spot check, quick presets + voice mic, and Uber-style live post-submit tracker (`Searching Van → Assigned (ETA) → Picked Up → Delivered`).
  - **Dispatch (`?tab=command`):** Interactive map click-to-inspect popup card, toggleable `Hot Zones` AI heatmap overlay, and compact `Ask Dispatch AI` box inside `Plan & Log`.
