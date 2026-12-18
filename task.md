# WarmRoute Phase 4 Checklist (HTTPS + Uber/Rapido UX + Precision AI)

## Step 1: AWS Amplify HTTPS Hosting
- [x] Create AWS Amplify Hosting app + branch and deploy current `web/dist` zip over HTTPS (`https://*.amplifyapp.com`)
- [x] Verify HTTPS response (`200 OK`) and zero `"Not secure"` errors

## Step 2: Backend Precision, AI Forecast, What-If Copilot, Step Functions & MCP
- [x] Add `tags` (`family`, `medical`, `general`) to `data/shelters.json` & `solver/models.py`; wire shelter tag matching + Dynamic Cold-Exposure Risk Score (`0–100`) into `solver/ortools_pdp.py` and `solver/tests/test_solver.py`
- [x] Add `POST /vehicles/{id}/location` in `api/vehicles.py`, `GET /forecast` (`api/forecast.py`), and `POST /agent/ask` What-If simulator in `api/agent.py`
- [x] Add `PatrolEscalationStateMachine` (Step Functions) + EventBridge Scheduler + new API routes in `infra/template.yaml` and create `mcp_server.py`
- [x] Add tests in `api/tests/` and run `.venv/bin/pytest -v`

## Step 3: Uber / Rapido Frontend Upgrades
- [x] Upgrade `DriverView.tsx` with single-van live route mini-map, `ON DUTY / OFFLINE` pill, Spoken Brief (`speechSynthesis`), bottom action sheet, and 45s GPS ping
- [x] Upgrade `ReportView.tsx` with interactive map pin-drop, duplicate warning, and Uber-style live van ETA tracker after pin creation
- [x] Upgrade `MapView.tsx` & `CommandPanel.tsx` with `Hot Zones` AI heatmap toggle, interactive marker action card, and `Ask Dispatch AI` What-If box

## Step 4: Deploy, Verify Live HTTPS + End-to-End, Inspect Screenshots & Ship
- [x] Deploy updated SAM stack (`infra/template.yaml`) and sync final `web/dist` to Amplify HTTPS + S3
- [x] Smoke test live `/forecast`, `/agent/ask`, `/vehicles/{id}/location`, Step Functions, and Amplify HTTPS URL
- [x] Inspect headless Chrome screenshots across desktop & mobile views
- [x] Run `.venv/bin/pytest -v` and `npm --prefix web run build`, update `docs/architecture.svg` & `README.md`, and push to `origin main`
