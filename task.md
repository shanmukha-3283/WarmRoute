# WarmRoute Task Checklist (Phase 2 Upgrade)

## Phase 1: Real Road Matrix, Benchmark & AWS Event Architecture
- [x] Precompute Delhi road travel-time matrix (`data/travel_matrix.json`) using OSRM/OSM (`osrm_osm_delhi_road`) + wire `solver/travel.py` matrix lookup with straight-line fallback (`osmnx` Overpass timed out >90s, replaced with OSRM Table API)
- [x] Refine `sim/night.py` rolling simulation (`step_minutes=15`) and regenerate `sim/results.md`
- [x] Add smart Hinglish/English fallback field hints in `api/parse.py` (while keeping `status: "fallback"` when Bedrock is unauthorized)
- [x] Wire `WarmRouteSolverDLQ` (SQS), `WarmRouteEventBus` (EventBridge), `WarmRouteAlertTopic` (SNS), CloudWatch metrics, and `BriefingFunction` (`GET /briefing` + EventBridge trigger) in `infra/template.yaml`
- [x] Deploy updated SAM stack, upload `data/travel_matrix.json` to S3, and test live EventBridge + Briefing + `< 5s` solver loop

## Phase 2: UI & Theme Redesign + New Features
- [x] Redesign UI with Civic Daylight + Night Ops toggle using Esri Gray Base + Reference tiles (`web/DESIGN.md`, `web/src/`)
- [x] Upgrade Command view: floating HUD, 3-tab dispatch sheet (`Plan` / `Fleet & Beds` / `Pins` with `map.flyTo`), live Delhi min-temp advisory (Open-Meteo)
- [x] Upgrade Report view: GPS `"Use My Location"` + category filter & search + smart fallback pre-fill
- [x] Upgrade Driver view: Crew Brief card from `GET /briefing` + capacity bar
- [x] Add `Briefing & AWS` view (`?tab=briefing`) showing End-of-Night Coordinator Summary, live AWS service telemetry, and architecture diagram

## Phase 3: Audit, Diagram, Verification & Ship
- [x] Inspect headless Chrome screenshots across `1280px`, `768px`, and `360px` (Light & Night themes + all tabs) and fix any issues
- [x] Create `docs/architecture.svg` and update `README.md` with upgraded architecture, benchmark, and live links
- [x] Run `.venv/bin/pytest -v`, `npm --prefix web run build`, live AWS smoke tests, and push to `WarmRoute.git`
