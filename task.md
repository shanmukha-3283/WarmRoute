# WarmRoute Phase 5 Checklist (End-of-Day Submission Upgrade)

- [x] Create git safety backup tag `backup-pre-phase5` (`4ee7909`) & confirm live Bedrock block (`Operation not allowed`)
- [x] Write `DESIGN.md` and update `requirements.md` & `task.md`
- [x] Upgrade `solver/travel.py` (IST traffic-aware multipliers), `solver/ortools_pdp.py` (urgency/cold-risk wait bounds + high drop penalty + Greedy warm-start + never-worse guard), `solver/explain.py` (counterfactual alt-vehicle ETA deltas), and `sim/night.py` (rolling `age_seconds` + `hotspot_id` tracking fix + p50/p95 solve stats)
- [x] Re-run 50-night parallel benchmark (`sim/benchmark.py`) — OR-Tools beats Greedy on **every metric** (`239` vs `506` unserved, `26.3` vs `31.9` min mean wait, `130.3` vs `182.2` min worst wait, `273.5` vs `288.7` km/night)
- [x] Upgrade backend (`api/common.py` PII redaction, `api/pins.py`, `api/forecast.py` fog/wind-chill/Monte Carlo, `api/agent.py` auditLog, `api/briefing.py` live DLQ depth + Decimal fix + traffic + AI engine status) + tests
- [x] Upgrade frontend (`web/index.html` + `index.css` dark-mode parity, `web/public/manifest.webmanifest` + `sw.js`, `web/src/lib/ai.ts` + `offlineQueue.ts`, all 5 views + benchmark chart + Observability dashboard)
- [x] Write `docs/VIDEO_SCRIPT.md` (2:45 script + shot list for Polly/Canva/CapCut)
- [x] Verify `.venv/bin/pytest -q` (`19 passed`), `npm --prefix web run build` (`2.33s`), headless Chrome screenshots (`v2`), and live AWS smoke tests
- [x] Deploy Amplify HTTPS (`jobId: 3`, `HTTP/2 200`), S3 backup, CloudFormation backend, and pinned `SolverFunction` ECR digest (`sha256:51b3c234571b...`) — live counterfactuals + PII redaction + `dlqDepth: 0` + `1110 ms` solve verified
- [x] Update `README.md` and push to `origin/main`
