# WarmRoute — 2:45 Demo Video Script & Shot List

> **Tools:** Record live screen at `1280×720` (Chrome on `https://prod.d1x8ypvjy33qwo.amplifyapp.com`). Generate narration with **Amazon Polly** (or ElevenLabs), add captions + `architecture.svg` overlay in **Canva** or **CapCut**.  
> **Disclosure:** State clearly that Delhi incidents are synthetic demonstration data, and Bedrock currently uses a deterministic fallback on the AWS Free Plan.

---

## Timeline & Narration

### 0:00 – 0:15 · The Problem (15s)
- **Visual:** Dispatch Map in **Night Ops** mode showing Delhi pins, amber/crimson **AI Hot Zones**, and active vans. Lower-third text: *"WarmRoute — Cold-Wave Dispatch Decision Support"*.
- **Narration:**
  > "Every winter night in Delhi, outreach vans race falling temperatures to reach people sleeping outside — before beds fill up. WarmRoute turns noisy street reports into live, explainable van routes in seconds."

### 0:15 – 0:50 · Volunteer Report + Offline PWA + PII Redaction (35s)
- **Visual:** Switch to **Report** tab (`?tab=report`). Tap **Use GPS** (or tap map), click **Family / Children** preset, speak or paste `"3 log station ke paas so rahe hain, ek bimaar, call 9876543210"`, tap **Auto-Fill**, show **AI Extraction Confidence** bars, then tap **Request Patrol Van**. Show live **Van ETA tracker** + **AI Safety Guidance** card (`112` button).
- **Narration:**
  > "A volunteer drops a pin, speaks in Hinglish or English, and WarmRoute auto-fills urgency and needs while redacting phone numbers and IDs for privacy. Even on flaky night networks, reports queue offline and sync automatically — and the volunteer immediately sees a live van ETA plus cold-safety guidance."

### 0:50 – 1:25 · Live Shelter Full → OR-Tools Re-Route + Driver View (35s)
- **Visual:** Split or switch to **Shelter Kiosk** (`?tab=shelter&id=S1&lock=1`) showing **AI Surge Forecast**, **Full ~Xm**, and tap **Mark Full (0 Beds)**. Switch back to **Dispatch Map** — watch route flash and **Counterfactual Decision** log appear (`vs Van Bravo: +X min wait`). Open **Driver View** (`?tab=driver&van=V2&lock=1`), tap **EN / HI**, tap **Speak Brief**, show **AI Stop Prep Kit**.
- **Narration:**
  > "When Kashmere Gate Rain Basera taps 'Mark Full', DynamoDB Streams fires our containerized CP-SAT and OR-Tools solver. Within seconds, routes flash redrawn, vans divert automatically, and drivers see a single-thumb screen with an AI prep kit and spoken Hindi or English briefing."

### 1:25 – 1:55 · AI Forecasting, What-If Copilot & Agent Inbox (30s)
- **Visual:** On **Dispatch**, click **Stage: ... →** banner (Monte Carlo confidence), expand **Ask Dispatch AI (What-If)**, click **"Close S1 shelter?"** to show before/after delta cards (`Δ Unserved`, `Δ Drive`), then show **Coordinator Inbox** with **Approve / Dismiss** + **Log** audit trail.
- **Narration:**
  > "Behind the map, Open-Meteo wind-chill and fog data power a 200-trial Monte Carlo staging forecast. Coordinators can ask 'What if S1 closes?' inside an isolated solver sandbox — without touching live data — and approve agent proposals with a full human audit log."

### 1:55 – 2:30 · Benchmark & AWS Architecture (35s)
- **Visual:** Open **HQ / AWS** tab (`?tab=briefing`). Pan across **Observability Strip** (Solve latency, Plan Churn, SQS DLQ depth, Traffic Multiplier), **AI Engine Transparency** table, **50-Night Benchmark** chart, and `architecture.svg` (mention EventBridge, Step Functions 15-min check, SNS, MCP 4-tool server).
- **Narration:**
  > "WarmRoute runs event-driven on AWS: DynamoDB Streams, an SQS dead-letter queue, EventBridge, Step Functions, SNS alerts, and an MCP server. By warm-starting OR-Tools from our greedy baseline with Cold-Risk wait bounds, it cuts driving distance while matching served coverage — verified across 50 seeded Delhi nights."

### 2:30 – 2:45 · Impact, Honesty & Safety (15s)
- **Visual:** Return to **Dispatch Map** (Civic Daylight theme), zoom out to show footer notice `"Decision support only. For emergencies call 112. Synthetic demonstration data only."`
- **Narration:**
  > "All data shown is synthetic, and Bedrock tool-calling is wired with a transparent deterministic fallback while on AWS Free Plan. WarmRoute is decision support for outreach teams — for emergencies, always call 112."

---

## Pre-Recording Checklist
- [ ] Run `POST /sim/reset` so demo starts cleanly
- [ ] Confirm `https://prod.d1x8ypvjy33qwo.amplifyapp.com` loads with **HTTPS padlock**
- [ ] Test mic/audio volume & keep browser window at `1280×720` (no personal tabs)
- [ ] Mention synthetic data & Free-Plan Bedrock fallback honestly
