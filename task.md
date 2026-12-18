# WarmRoute Phase 3 Checklist (P1 -> P2 -> P3)

## P1: Role-Locked Simple UI
- [x] Update `web/src/App.tsx` & `web/src/components/CommandPanel.tsx` to tuck Demo Simulator & HQ/AWS views behind clean toggles and support `?tab=driver&van=V1` / `?tab=shelter&id=S1`
- [x] Overhaul `web/src/components/DriverView.tsx` with Hero Next-Stop card, 1-tap Google Maps navigation, collapsed queue, and simple On-Duty/Break controls
- [x] Simplify `web/src/components/ReportView.tsx` with 3 quick-situation presets and Web Speech voice dictation
- [x] Type-check and build `web/` (`npm --prefix web run build`)

## P2: Realistic Patrol Outcomes & Shelter Caretaker Kiosk
- [x] Add `api/shelters.py` (`PATCH /shelters/{id}`) and wire into `infra/template.yaml` + `api/tests/`
- [x] Extend `api/pins.py`, `solver/`, and `web/src/lib/schemas.ts` for `BLANKET_DROPPED` & `NOT_FOUND` outcomes + Driver exception buttons ("Gave Blanket", "Not Found", "Shelter Full")
- [x] Build `web/src/components/ShelterView.tsx` (`?tab=shelter`) for live shelter bed updates

## P3: Agentic Coordinator Workflows (Bedrock + Deterministic Free-Plan Engine)
- [x] Add `api/agent.py` (`GET /agent`, `POST /agent/actions/{id}`, EventBridge `WarmRoutePlanUpdated` subscriber) with duplicate-pin detection, standby van positioning, blanket-relief overflow proposals, and Bedrock Converse tool-calling + Free-Plan fallback
- [x] Wire `AgentFunction` and routes in `infra/template.yaml` and add Coordinator **Action Inbox** in `web/src/components/CommandPanel.tsx`
- [x] Deploy updated SAM stack + synced `web/dist/` to AWS (`us-east-1`), inspect live screenshots (`1280px` & `360px`), run `pytest` + live API smoke tests, update `README.md`, and push to `main`
