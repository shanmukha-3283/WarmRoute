# WarmRoute Task Checklist

## M0: Setup
- [x] Initialize git repository in `/home/shanmukha/Night-patrol` with remote `origin` -> `https://github.com/shanmukha-3283/WarmRoute.git`
- [x] Move `SPEC.md` and `Night Patrol Winter Hacks Build Report.md` into `docs/`
- [x] Create `requirements.md`, `task.md`, `OPEN_QUESTIONS.md`, `.gitignore`, `.env.example`
- [x] Install external skills (`frontend-design`, `web-design-guidelines`, `vercel-react-best-practices`, `aws-sdk-python-usage`) into `.agents/skills/` after checking `--list`
- [x] Create custom project skills `.agents/skills/warmroute-domain/SKILL.md` and `.agents/skills/ortools-pdp-recipe/SKILL.md`
- [ ] Verify Bedrock Converse access in `us-east-1` (currently `Operation not allowed`; enable in AWS Console / Startup request while M1–M5 build) and deploy M0/M1 SAM stack
- [ ] Initial commit to `main`

## M1: Foundation & Static Data
- [x] Scaffold `data/`, `api/`, `solver/`, `sim/`, `web/`, `infra/`, `eval/`
- [x] Author Delhi synthetic `data/config.json`, `hotspots.json` (~40 hotspots with Hindi/Hinglish aliases), `shelters.json` (4 shelters), `vehicles.json` (4 vans)
- [x] Write `infra/template.yaml` (DynamoDB `warmroute` with Streams + TTL, S3 data bucket, HTTP API, Lambdas, least-privilege IAM)
- [x] Implement `api/` handlers for `GET /state`, `POST /pins`, `PATCH /pins/{id}`, `POST /vehicles/{id}/status`, `POST /sim/*`
- [x] Deploy dev stack and verify `POST /pins` -> DynamoDB -> `GET /state`

## M2: Baseline
- [x] Implement travel-time utility (straight-line × 1.3 at 25 km/h) and `solver/greedy.py`
- [x] Verify greedy dispatcher returns valid routes on synthetic night

## M3: Solver
- [x] Implement Stage 1 shelter assignment + Stage 2 OR-Tools PDP routing + warm-start in `solver/`
- [x] Pass all 8 solver acceptance tests (`solver/tests/`) including 40-pin 5-vehicle <= 3s

## M4: Live Loop
- [x] Package `solver` as Python 3.12 container image Lambda (`solver/Dockerfile`)
- [x] Wire DynamoDB Stream (`PIN#`, `VEH#`, `SHELTER#`, 2s batching) + conditional `META.lastPlanVersion` write
- [x] Verify end-to-end re-plan in < 5s via `GET /state` (cold start 26.6s, warm 5-pin burst 5.52s with 2s batching + 2s solver)

## M5: Frontend UI
- [x] Build Command view (dark `#0B1220` Leaflet map, pulsing urgency pins, route flash, shelter rings, solver panel, Surge/Replay/Reset)
- [x] Build Report view (manual form fallback + mobile layout, >= 44px targets) and Driver view (vehicle selector + next-stop list)
- [x] Add safety footer ("Decision support only. For emergencies call 112.") on every view

## M6: Say-it Reporting
- [x] Implement `POST /reports/parse` (direct Bedrock Converse forced `record_report` tool call, 6 few-shots, Pydantic validation, confidence < 0.6 rule, 8s timeout fallback)
- [x] Add Parse card UI (tappable candidate chips, medical/child red flag, one-tap Confirm)
- [x] Create `eval/messages.jsonl` (30 messages) and `api/eval_parse.py`, run unit tests with mocked Bedrock
- [ ] Run live `api/eval_parse.py` once Bedrock model access is authorized on the AWS account

## M7: Proof & Explanations
- [x] Implement `solver/explain.py` template-based route-change explanations + unit tests
- [x] Implement `sim/` night simulator & `sim/benchmark.py` (50 nights greedy vs solver -> `sim/results.md`)

## M8: Ship
- [x] Add optional `api/briefing.py` (direct Bedrock with templated fallback) + unit test
- [x] Run accessibility & `web-design-guidelines` audit
- [x] Deploy public production stack, finalize `README.md` with measured benchmark table, push to GitHub
