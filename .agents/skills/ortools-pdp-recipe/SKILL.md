---
name: ortools-pdp-recipe
description: How to model and re-solve WarmRoute pickup-and-delivery routing with OR-Tools. Use for any solver, greedy baseline, or explanation change.
---
# OR-Tools Pickup-and-Delivery Recipe

- **Pure Python library (`solver/`):** No AWS imports; fully unit-testable locally.
- **Travel time:** Straight-line haversine distance × 1.3 at 25 km/h (seconds), unless precomputed matrix is provided. Service times: 300s (5 min) per pickup, 180s (3 min) per drop-off. Planning horizon: 36000s (10h).
- **Stage 1 (Shelter assignment):** Assign each open pin to a shelter without exceeding `bedsFree`, minimizing urgency-weighted pin-to-shelter travel time. Unplaceable pins are `unserved` with reason `no_beds`.
- **Stage 2 (OR-Tools Routing):**
  - Each assigned pin -> `(pickup_node, delivery_node)` at its assigned shelter.
  - Same-vehicle + pickup-before-delivery (`AddPickupAndDelivery`).
  - Capacity dimension: `+headcount` at pickup, `-headcount` at delivery, capped at vehicle `capacity`.
  - Time dimension: travel + service time, horizon 36000s. Soft upper bound of 2700s (45 min) from report time for urgency 3 pickups.
  - Vehicles start at their current position (`lat`, `lng` / `hotspotId`). Onboard pins have deliveries locked to their carrying vehicle.
  - Optional pairs: disjunction per pair with penalty scaled by `3600 * urgency * headcount` (pickup & delivery active together).
  - Search: `PATH_CHEAPEST_ARC` first solution + `GUIDED_LOCAL_SEARCH` metaheuristic, `time_limit = 3s`. Warm-start from previous plan routes when feasible.
- **Fallbacks & Explanations:**
  - Always keep `solver/greedy.py` working (runtime fallback if OR-Tools fails/times out, plus benchmark baseline).
  - `solver/explain.py` generates template-based plain-language explanations with exact ETAs/detour minutes (never call an LLM).
- **Packaging:** Deploy `solver` Lambda as a Python 3.12 Docker container image (`PackageType: Image`) in AWS SAM so `ortools` C++ binaries run reliably.
