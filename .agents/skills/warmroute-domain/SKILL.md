---
name: warmroute-domain
description: WarmRoute data model, API contract, safety rules, and AWS architecture. Use when touching pins, vehicles, shelters, plans, or any API handler.
---
# WarmRoute Domain Contract

- **Source of truth:** `docs/SPEC.md` (branded as WarmRoute; table/stack name `warmroute`, API paths/fields exact per Section 5).
- **Single DynamoDB table:** `warmroute`, keys `pk` (`CITY#<cityId>`) and `sk`:
  - `PIN#<ulid>`: `hotspotId`, `headcount` (1-50), `urgency` (1-3), `needs` (list), `status` (`OPEN`, `ASSIGNED`, `PICKED_UP`, `DELIVERED`, `CANCELLED`), `reportedAt`, `rawMessage` (optional, 24h TTL), `confirmed`, `ttl`.
  - `VEH#<id>`: `name`, `capacity`, `lat`, `lng`, `hotspotId`, `onboard` (list of pinIds), `status` (`IDLE`, `EN_ROUTE`, `OFFLINE`).
  - `SHELTER#<id>`: `name`, `lat`, `lng`, `bedsTotal`, `bedsFree`, `openUntil`.
  - `PLAN`: `version` (int), `routes`, `unserved`, `metrics`, `explanations`, `createdAt`.
  - `META`: `lastPlanVersion` (used for conditional writes).
- **Rules:**
  - All data is synthetic; never store real personal details or log raw volunteer messages.
  - Every API response includes `planVersion`. Errors follow `{"error": {"code": "string", "message": "string"}}`.
  - Creating or updating pins, vehicles, or shelters must trigger the solver via DynamoDB Streams (never invoke solver directly from API handlers).
  - Solver Lambda uses `ReservedConcurrentExecutions: 1` and conditional writes on `META.lastPlanVersion`.
  - `POST /sim/*` endpoints are enabled only when `ENABLE_SIM == "true"`.
  - Every UI view and README must show: `"Decision support only. For emergencies call 112."`
