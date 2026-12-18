"""Greedy nearest-pin dispatcher (benchmark baseline and runtime fallback)."""

from __future__ import annotations

import time
from typing import Any

from .models import (
    CityConfig,
    Pin,
    PlanMetrics,
    PlanResult,
    Shelter,
    Stop,
    Vehicle,
    VehicleRoute,
    route_signature,
)
from .travel import TravelMatrix, travel_seconds


def _nearest_shelter(
    lat: float,
    lng: float,
    headcount: int,
    shelters: list[Shelter],
    beds_left: dict[str, int],
    cfg: CityConfig,
    matrix: TravelMatrix | None = None,
    from_id: str | None = None,
) -> tuple[Shelter, int] | None:
    best: tuple[int, Shelter] | None = None
    for shelter in shelters:
        if beds_left.get(shelter.id, 0) < headcount:
            continue
        secs = (
            matrix.lookup(
                from_id, shelter.id, lat, lng, shelter.lat, shelter.lng, cfg.speed_kmh, cfg.detour_factor
            )
            if matrix
            else travel_seconds(lat, lng, shelter.lat, shelter.lng, cfg.speed_kmh, cfg.detour_factor)
        )
        if best is None or secs < best[0]:
            best = (secs, shelter)
    if best is None:
        return None
    return best[1], best[0]


def solve_greedy(
    pins: list[Pin],
    vehicles: list[Vehicle],
    shelters: list[Shelter],
    config: CityConfig | None = None,
    previous_plan: dict[str, Any] | None = None,
    travel_matrix: TravelMatrix | None = None,
) -> PlanResult:
    """Dispatch each available vehicle greedily: onboard dropoffs, then nearest pin -> shelter."""
    t0 = time.perf_counter()
    cfg = config or CityConfig()
    matrix = travel_matrix or TravelMatrix.from_file()

    beds_left = {s.id: max(0, s.beds_free) for s in shelters}
    pin_by_id = {p.id: p for p in pins}

    # Open/assigned pins awaiting pickup
    remaining_pins: dict[str, Pin] = {
        p.id: p
        for p in pins
        if p.status in ("OPEN", "ASSIGNED") and p.headcount > 0
    }

    # Track per-vehicle simulation state
    active_vehicles = [v for v in vehicles if v.status != "OFFLINE" and v.capacity > 0]
    veh_pos: dict[str, tuple[float, float]] = {v.id: (v.lat, v.lng) for v in active_vehicles}
    veh_loc_id: dict[str, str | None] = {v.id: (v.hotspot_id or None) for v in active_vehicles}
    veh_time: dict[str, int] = {v.id: 0 for v in active_vehicles}
    veh_load: dict[str, int] = {v.id: 0 for v in active_vehicles}
    veh_stops: dict[str, list[Stop]] = {v.id: [] for v in active_vehicles}

    unserved_reasons: dict[str, str] = {}

    # 1. Deliver onboard pins first (already picked up and on a specific vehicle)
    for v in active_vehicles:
        onboard_pins = [pin_by_id[pid] for pid in v.onboard if pid in pin_by_id]
        initial_load = sum(p.headcount for p in onboard_pins)
        veh_load[v.id] = initial_load
        # Remove onboard pins from remaining pickups just in case
        for p in onboard_pins:
            remaining_pins.pop(p.id, None)

        pending_onboard = list(onboard_pins)
        while pending_onboard:
            cur_lat, cur_lng = veh_pos[v.id]
            best_choice: tuple[int, Pin, Shelter] | None = None
            for p in pending_onboard:
                res = _nearest_shelter(
                    cur_lat, cur_lng, p.headcount, shelters, beds_left, cfg, matrix, veh_loc_id[v.id]
                )
                if res is not None:
                    sh, secs = res
                    if best_choice is None or secs < best_choice[0]:
                        best_choice = (secs, p, sh)
            if best_choice is None:
                for p in pending_onboard:
                    unserved_reasons[p.id] = "no_beds"
                break
            secs, chosen_pin, chosen_shelter = best_choice
            arrival = veh_time[v.id] + secs
            if arrival + cfg.dropoff_service_sec > cfg.horizon_sec:
                unserved_reasons[chosen_pin.id] = "horizon"
                pending_onboard.remove(chosen_pin)
                continue
            beds_left[chosen_shelter.id] -= chosen_pin.headcount
            veh_load[v.id] = max(0, veh_load[v.id] - chosen_pin.headcount)
            veh_time[v.id] = arrival + cfg.dropoff_service_sec
            veh_pos[v.id] = (chosen_shelter.lat, chosen_shelter.lng)
            veh_loc_id[v.id] = chosen_shelter.id
            veh_stops[v.id].append(
                Stop(
                    type="dropoff",
                    pin_id=chosen_pin.id,
                    shelter_id=chosen_shelter.id,
                    eta_minutes=max(0, round(arrival / 60)),
                    load_after=veh_load[v.id],
                )
            )
            pending_onboard.remove(chosen_pin)

    # 2. Greedily assign remaining pins by earliest available vehicle & nearest pin (tie-break urgency)
    while remaining_pins and active_vehicles:
        best_step: tuple[tuple[int, int, int], Vehicle, Pin, Shelter, int, int] | None = None
        for v in active_vehicles:
            cur_lat, cur_lng = veh_pos[v.id]
            avail_cap = v.capacity - veh_load[v.id]
            if avail_cap <= 0:
                continue
            for p in remaining_pins.values():
                if p.headcount > avail_cap:
                    continue
                to_pin_sec = matrix.lookup(
                    veh_loc_id[v.id], p.hotspot_id, cur_lat, cur_lng, p.lat, p.lng, cfg.speed_kmh, cfg.detour_factor
                )
                pickup_arrival = veh_time[v.id] + to_pin_sec
                pickup_done = pickup_arrival + cfg.pickup_service_sec
                sh_res = _nearest_shelter(
                    p.lat, p.lng, p.headcount, shelters, beds_left, cfg, matrix, p.hotspot_id
                )
                if sh_res is None:
                    continue
                shelter, to_sh_sec = sh_res
                dropoff_arrival = pickup_done + to_sh_sec
                if dropoff_arrival + cfg.dropoff_service_sec > cfg.horizon_sec:
                    continue
                # Score: earliest pickup arrival, then highest urgency, then shortest total leg
                score = (pickup_arrival, -p.urgency, to_pin_sec + to_sh_sec)
                if best_step is None or score < best_step[0]:
                    best_step = (score, v, p, shelter, pickup_arrival, dropoff_arrival)

        if best_step is None:
            break

        _, v, p, shelter, pickup_arrival, dropoff_arrival = best_step
        beds_left[shelter.id] -= p.headcount
        load_after_pickup = veh_load[v.id] + p.headcount
        veh_stops[v.id].append(
            Stop(
                type="pickup",
                pin_id=p.id,
                hotspot_id=p.hotspot_id,
                eta_minutes=max(0, round(pickup_arrival / 60)),
                load_after=load_after_pickup,
            )
        )
        veh_stops[v.id].append(
            Stop(
                type="dropoff",
                pin_id=p.id,
                shelter_id=shelter.id,
                eta_minutes=max(0, round(dropoff_arrival / 60)),
                load_after=veh_load[v.id],
            )
        )
        veh_time[v.id] = dropoff_arrival + cfg.dropoff_service_sec
        veh_pos[v.id] = (shelter.lat, shelter.lng)
        veh_loc_id[v.id] = shelter.id
        remaining_pins.pop(p.id, None)

    for p in remaining_pins.values():
        if p.id not in unserved_reasons:
            if sum(beds_left.values()) < p.headcount:
                unserved_reasons[p.id] = "no_beds"
            elif all(v.capacity < p.headcount for v in active_vehicles):
                unserved_reasons[p.id] = "over_capacity"
            else:
                unserved_reasons[p.id] = "unassigned"

    routes: list[VehicleRoute] = []
    total_travel_min = 0
    objective = 0
    for v in vehicles:
        stops = tuple(veh_stops.get(v.id, []))
        total_min = round(veh_time.get(v.id, 0) / 60)
        total_travel_min += total_min
        objective += veh_time.get(v.id, 0)
        routes.append(VehicleRoute(vehicle_id=v.id, total_minutes=total_min, stops=stops))

    unserved = sorted(unserved_reasons.keys())
    for pid in unserved:
        p = pin_by_id.get(pid)
        if p is not None:
            objective += 3600 * p.urgency * p.headcount

    solve_ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
    new_sig = {r.vehicle_id: tuple(f"{s.type}:{s.pin_id}" for s in r.stops) for r in routes}
    prev_sig = route_signature(previous_plan)
    churn = sum(1 for vid, seq in new_sig.items() if prev_sig and prev_sig.get(vid) != seq)

    return PlanResult(
        routes=routes,
        unserved=unserved,
        metrics=PlanMetrics(
            objective=objective,
            solve_ms=solve_ms,
            unserved_count=len(unserved),
            total_travel_minutes=total_travel_min,
            route_churn=churn,
        ),
        explanations=[],
        unserved_reasons=unserved_reasons,
    )
