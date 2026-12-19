"""Template-based explainable re-plan generator (zero LLM calls)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from .models import Explanation, Pin, PlanResult, Vehicle
from .travel import TravelMatrix

_IST = timezone(timedelta(hours=5, minutes=30))
_URGENCY_LABELS = {1: "low", 2: "standard", 3: "critical"}


def _short_pin(pin_id: str) -> str:
    return pin_id[-6:] if len(pin_id) > 6 else pin_id


def _format_eta_clock(base_time: datetime, eta_minutes: int) -> str:
    target = base_time.astimezone(_IST) + timedelta(minutes=eta_minutes)
    return target.strftime("%I:%M %p").lstrip("0")


def _index_plan(plan_dict: dict[str, Any] | None) -> tuple[dict[str, tuple[str, int]], set[str]]:
    assigned: dict[str, tuple[str, int]] = {}
    unserved: set[str] = set()
    if not plan_dict:
        return assigned, unserved
    for route in plan_dict.get("routes", []):
        vid = str(route.get("vehicleId", ""))
        for stop in route.get("stops", []):
            if stop.get("type") == "pickup":
                pid = str(stop.get("pinId", ""))
                eta = int(stop.get("etaMinutes", 0))
                assigned[pid] = (vid, eta)
    for pid in plan_dict.get("unserved", []):
        unserved.add(str(pid))
    return assigned, unserved


def _counterfactual_clause(
    pin: Pin | None,
    chosen_vid: str,
    chosen_eta: int,
    vehicles: list[Vehicle],
    route_end_minutes: dict[str, int],
    matrix: TravelMatrix,
) -> str:
    """Compute best alternative vehicle ETA delta from ground-truth travel matrix."""
    if pin is None:
        return ""
    best_alt: tuple[int, str] | None = None
    for v in vehicles:
        if v.id == chosen_vid or v.status == "OFFLINE" or v.capacity < pin.headcount:
            continue
        travel_sec = matrix.lookup(
            v.hotspot_id or None,
            pin.hotspot_id,
            v.lat,
            v.lng,
            pin.lat,
            pin.lng,
        )
        alt_eta = route_end_minutes.get(v.id, 0) + round(travel_sec / 60)
        if best_alt is None or alt_eta < best_alt[0]:
            best_alt = (alt_eta, v.name or v.id)
    if best_alt is None:
        return ""
    alt_eta, alt_name = best_alt
    delta = alt_eta - chosen_eta
    if delta > 0:
        return f" (vs {alt_name}: +{delta} min wait)"
    if delta == 0:
        return f" (tied ETA with {alt_name})"
    return f" (balances load vs {alt_name})"


def generate_explanations(
    previous_plan: dict[str, Any] | None,
    new_plan: PlanResult,
    pins: list[Pin],
    vehicles: list[Vehicle],
    reference_time: datetime | None = None,
    travel_matrix: TravelMatrix | None = None,
) -> list[Explanation]:
    """Compare previous and new plans and emit counterfactual plain-language explanations."""
    base_time = reference_time or datetime.now(timezone.utc)
    matrix = travel_matrix or TravelMatrix.from_file()
    pin_map = {p.id: p for p in pins}
    veh_names = {v.id: v.name for v in vehicles}
    route_end_minutes = {r.vehicle_id: r.total_minutes for r in new_plan.routes}

    prev_assigned, prev_unserved = _index_plan(previous_plan)
    new_assigned, new_unserved = _index_plan(new_plan.to_dict())

    explanations: list[Explanation] = []

    # Check all pins present in new plan (pickups) or unserved
    seen_pins = set(new_assigned.keys()) | new_unserved
    for pid in sorted(seen_pins):
        pin = pin_map.get(pid)
        urgency_label = _URGENCY_LABELS.get(pin.urgency if pin else 2, "standard")
        short_id = _short_pin(pid)

        if pid in new_unserved:
            if pid not in prev_unserved:
                reason = new_plan.unserved_reasons.get(pid, "capacity")
                reason_text = (
                    "no free shelter beds"
                    if reason == "no_beds"
                    else "vehicle capacity or time limit"
                )
                hc = pin.headcount if pin else 1
                explanations.append(
                    Explanation(
                        pin_id=pid,
                        kind="dropped",
                        text=(
                            f"Pin {short_id} unserved ({reason_text}): "
                            f"{urgency_label} urgency, headcount {hc}."
                        ),
                    )
                )
            continue

        new_vid, new_eta = new_assigned[pid]
        new_vname = veh_names.get(new_vid, new_vid)
        eta_clock = _format_eta_clock(base_time, new_eta)
        cf_note = _counterfactual_clause(
            pin, new_vid, new_eta, vehicles, route_end_minutes, matrix
        )

        if pid not in prev_assigned:
            explanations.append(
                Explanation(
                    pin_id=pid,
                    kind="assigned",
                    text=(
                        f"Pin {short_id} assigned to {new_vname}: "
                        f"{urgency_label} urgency, arrives {eta_clock} ({new_eta} min){cf_note}."
                    ),
                )
            )
            continue

        prev_vid, prev_eta = prev_assigned[pid]
        prev_vname = veh_names.get(prev_vid, prev_vid)
        if prev_vid != new_vid:
            explanations.append(
                Explanation(
                    pin_id=pid,
                    kind="reassigned",
                    text=(
                        f"Pin {short_id} moved from {prev_vname} to {new_vname}: "
                        f"{urgency_label} urgency, arrives {eta_clock} ({new_eta} min){cf_note}."
                    ),
                )
            )
        elif new_eta - prev_eta > 5:
            detour = new_eta - prev_eta
            explanations.append(
                Explanation(
                    pin_id=pid,
                    kind="delayed",
                    text=(
                        f"Pin {short_id} delayed by {detour} min: "
                        f"{urgency_label} urgency. {new_vname} arrives {eta_clock} ({new_eta} min)."
                    ),
                )
            )

    return explanations
