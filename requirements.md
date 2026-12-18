# WarmRoute Requirements

**Product:** WarmRoute (originally Night Patrol) — live cold-wave dispatch and shelter-routing decision support for NGO coordinators, volunteers, and van drivers.
**Safety framing:** Decision support only, not an emergency service. For medical emergencies in India, call 112. Synthetic data only; never store real personal details.
**Source of truth:** [docs/SPEC.md](docs/SPEC.md) (with project/UI/AWS resource branding set to `warmroute` per user instruction).

## Architecture & Stack
- **Frontend (`web/`):** React, Vite, TypeScript (strict mode), Tailwind CSS, Leaflet (`react-leaflet`). Polls `GET /state?since=<planVersion>` every 2s.
- **API (`api/`):** Python 3.12 AWS Lambda handlers behind API Gateway HTTP API (`GET /state`, `POST /reports/parse`, `POST /pins`, `PATCH /pins/{id}`, `POST /vehicles/{id}/status`, `POST /sim/surge|replay|reset` when `ENABLE_SIM=true`). Input validated with Pydantic / Zod.
- **Solver (`solver/`):** Pure Python OR-Tools pickup-and-delivery routing + Stage 1 shelter assignment + greedy baseline (`solver/greedy.py`) + template-based explanations (`solver/explain.py`). Packaged as a Python 3.12 container image Lambda (`ReservedConcurrentExecutions: 1`) triggered by DynamoDB Streams (`PIN#`, `VEH#`, `SHELTER#` filter, 2s batching window).
- **Database & Storage:** Single DynamoDB table (`warmroute`, keys `pk`/`sk`, Streams `NEW_AND_OLD_IMAGES`, TTL `ttl`) + S3 bucket for static city data (`data/config.json`, `hotspots.json`, `shelters.json`, `vehicles.json`).
- **AI Extraction (`POST /reports/parse`):** Direct Amazon Bedrock Converse API call with forced `record_report` tool call, 6 few-shot examples, Pydantic validation, confidence < 0.6 clarifying-question rule, medical/child flag, and 8s timeout fallback to manual form.
- **Simulator & Benchmark (`sim/`):** Seeded synthetic night generator + 50-night benchmark comparing greedy baseline vs OR-Tools solver (`sim/results.md`).

## Milestones
- **M0 Setup:** Repo, docs, skills, `.env.example`, Bedrock & SAM Lambda smoke check.
- **M1 Foundation:** Repo layout, static Delhi data (~40 hotspots with Hindi/Hinglish aliases, shelters, vehicles), SAM stack (`warmroute`), DynamoDB + HTTP API (`POST /pins`, `GET /state`).
- **M2 Baseline:** Greedy dispatcher returning valid routes for a synthetic night.
- **M3 Solver:** OR-Tools two-stage solver + all 8 acceptance tests passing in `<= 3s`.
- **M4 Live Loop:** DynamoDB Stream -> `solver` Lambda -> conditional versioned `PLAN` write -> `< 5s` live re-plan visible via `GET /state`.
- **M5 UI:** Command view (dark `#0B1220` map, pulsing pins, animated routes, shelter rings, solver panel, Surge/Replay/Reset), Report view (manual form), Driver view (simple next-stop list).
- **M6 Say-it Reporting:** `POST /reports/parse` + Parse card UI + `eval/messages.jsonl` (30 messages) + `api/eval_parse.py`.
- **M7 Proof:** Explainable re-plan timeline (`solver/explain.py`) + 50-night benchmark (`sim/results.md`).
- **M8 Ship:** Stretch briefing/report (direct Bedrock + templated fallback), accessibility audit, production deploy (S3+CloudFront or Amplify), architecture diagram, README.
