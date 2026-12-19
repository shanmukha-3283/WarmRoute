"""Discrete-time synthetic night generator and rolling-horizon evaluator."""

from __future__ import annotations

import json
import random
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from solver import CityConfig, Pin, PlanResult, Shelter, Vehicle, solve_greedy
from solver.ortools_pdp import solve_pdp
from solver.travel import haversine_km

DATA_DIR = Path(__file__).resolve().parents[1] / "data"


@dataclass(frozen=True)
class NightPinEvent:
    """A synthetic pin arriving at minute `arrival_min` (0..480)."""

    arrival_min: int
    pin: Pin


@dataclass(frozen=True)
class NightStats:
    """Outcome metrics for one simulated cold-wave night."""

    seed: int
    total_pins: int
    total_people: int
    mean_wait_min: float
    worst_wait_min: float
    unserved_people: int
    km_driven: float
    solve_ms_samples: tuple[int, ...] = ()


def load_city_fixtures() -> tuple[CityConfig, list[dict], list[Shelter], list[Vehicle]]:
    raw_cfg = json.loads((DATA_DIR / "config.json").read_text(encoding="utf-8"))
    hotspots = json.loads((DATA_DIR / "hotspots.json").read_text(encoding="utf-8"))
    raw_shelters = json.loads((DATA_DIR / "shelters.json").read_text(encoding="utf-8"))
    raw_vehicles = json.loads((DATA_DIR / "vehicles.json").read_text(encoding="utf-8"))
    hs_map = {h["id"]: h for h in hotspots}

    cfg = CityConfig(
        city_id=raw_cfg["cityId"],
        speed_kmh=float(raw_cfg["speedKmh"]),
        detour_factor=float(raw_cfg["detourFactor"]),
        pickup_service_sec=int(raw_cfg["pickupServiceSec"]),
        dropoff_service_sec=int(raw_cfg["dropoffServiceSec"]),
        horizon_sec=int(raw_cfg["horizonSec"]),
    )
    shelters = [
        Shelter(
            id=s["id"],
            name=s["name"],
            lat=s["lat"],
            lng=s["lng"],
            beds_free=int(s["beds"]),
            beds_total=int(s["beds"]),
            open_until=s["openUntil"],
        )
        for s in raw_shelters
    ]
    vehicles = [
        Vehicle(
            id=v["id"],
            name=v["name"],
            capacity=int(v["capacity"]),
            lat=hs_map[v["depotHotspotId"]]["lat"],
            lng=hs_map[v["depotHotspotId"]]["lng"],
            hotspot_id=v["depotHotspotId"],
        )
        for v in raw_vehicles
    ]
    return cfg, hotspots, shelters, vehicles


def generate_night(seed: int, hotspots: list[dict]) -> list[NightPinEvent]:
    """Generate 20-60 synthetic pins spread over an 8-hour (480 min) winter night."""
    rng = random.Random(seed)
    count = rng.randint(20, 60)
    events: list[NightPinEvent] = []
    for idx in range(count):
        hs = rng.choice(hotspots)
        arrival_min = rng.randint(0, 479)
        headcount = rng.choices([1, 2, 3, 4], weights=[45, 30, 15, 10])[0]
        urgency = rng.choices([1, 2, 3], weights=[15, 55, 30])[0]
        pin = Pin(
            id=f"N{seed:02d}_P{idx:02d}",
            hotspot_id=hs["id"],
            lat=hs["lat"],
            lng=hs["lng"],
            headcount=headcount,
            urgency=urgency,
            status="OPEN",
        )
        events.append(NightPinEvent(arrival_min=arrival_min, pin=pin))
    events.sort(key=lambda e: e.arrival_min)
    return events


def simulate_night(
    seed: int,
    strategy: str = "solver",
    step_minutes: int = 15,
    night_minutes: int = 600,
) -> NightStats:
    """Simulate an 8-hour arrival window + 2-hour tail until 6 AM using rolling re-plans."""
    cfg, hotspots, base_shelters, base_vehicles = load_city_fixtures()
    events = generate_night(seed, hotspots)
    hs_map = {h["id"]: (h["lat"], h["lng"]) for h in hotspots}
    sh_coords = {s.id: (s.lat, s.lng) for s in base_shelters}

    shelters = {s.id: s for s in base_shelters}
    vehicles = {v.id: v for v in base_vehicles}
    pin_events = {e.pin.id: e for e in events}

    active_pins: dict[str, Pin] = {}
    picked_up_at: dict[str, int] = {}
    delivered_pins: set[str] = set()
    km_driven = 0.0
    prev_plan: dict | None = None
    solve_ms_samples: list[int] = []

    solve_fn: Callable[..., PlanResult]
    if strategy == "greedy":
        solve_fn = solve_greedy
    else:
        solve_fn = lambda pins, vehs, shs, c, previous_plan=None: solve_pdp(
            pins, vehs, shs, c, previous_plan=previous_plan, time_limit_seconds=1
        )

    next_idx = 0
    for now_min in range(0, night_minutes, step_minutes):
        # 1. Admit newly arrived pins up to now_min
        new_arrival = False
        while next_idx < len(events) and events[next_idx].arrival_min <= now_min:
            ev = events[next_idx]
            active_pins[ev.pin.id] = ev.pin
            next_idx += 1
            new_arrival = True

        if not active_pins:
            continue

        # Update rolling wait age_seconds so Cold-Risk wait escalation activates realistically
        aged_pins: list[Pin] = []
        for pid, p in active_pins.items():
            age_sec = max(0, (now_min - pin_events[pid].arrival_min) * 60)
            aged_pins.append(
                Pin(
                    id=p.id,
                    hotspot_id=p.hotspot_id,
                    lat=p.lat,
                    lng=p.lng,
                    headcount=p.headcount,
                    urgency=p.urgency,
                    status=p.status,
                    reported_at=p.reported_at,
                    age_seconds=age_sec,
                    needs=p.needs,
                )
            )

        # 2. Plan from current state
        plan = solve_fn(
            aged_pins,
            list(vehicles.values()),
            list(shelters.values()),
            cfg,
            previous_plan=prev_plan if new_arrival or prev_plan else None,
        )
        solve_ms_samples.append(int(plan.metrics.solve_ms))
        prev_plan = plan.to_dict()

        # 3. Advance simulation by step_minutes along each vehicle's planned stops
        for route in plan.routes:
            veh = vehicles[route.vehicle_id]
            cur_lat, cur_lng = veh.lat, veh.lng
            cur_loc_id = veh.hotspot_id
            onboard = list(veh.onboard)

            for stop in route.stops:
                if stop.eta_minutes > step_minutes:
                    break
                if stop.type == "pickup" and stop.pin_id in active_pins:
                    p = active_pins[stop.pin_id]
                    if p.id not in picked_up_at and stop.hotspot_id in hs_map:
                        t_lat, t_lng = hs_map[stop.hotspot_id]
                        km_driven += haversine_km(cur_lat, cur_lng, t_lat, t_lng) * cfg.detour_factor
                        cur_lat, cur_lng = t_lat, t_lng
                        cur_loc_id = stop.hotspot_id
                        picked_up_at[p.id] = max(
                            pin_events[p.id].arrival_min, now_min + stop.eta_minutes
                        )
                        onboard.append(p.id)
                        active_pins[p.id] = Pin(
                            id=p.id,
                            hotspot_id=p.hotspot_id,
                            lat=p.lat,
                            lng=p.lng,
                            headcount=p.headcount,
                            urgency=p.urgency,
                            status="PICKED_UP",
                        )
                elif stop.type == "dropoff" and stop.pin_id in active_pins:
                    p = active_pins[stop.pin_id]
                    if stop.shelter_id in sh_coords:
                        t_lat, t_lng = sh_coords[stop.shelter_id]
                        km_driven += haversine_km(cur_lat, cur_lng, t_lat, t_lng) * cfg.detour_factor
                        cur_lat, cur_lng = t_lat, t_lng
                        cur_loc_id = stop.shelter_id
                        if p.id in onboard:
                            onboard.remove(p.id)
                        sh = shelters[stop.shelter_id]
                        shelters[stop.shelter_id] = Shelter(
                            id=sh.id,
                            name=sh.name,
                            lat=sh.lat,
                            lng=sh.lng,
                            beds_free=max(0, sh.beds_free - p.headcount),
                            beds_total=sh.beds_total,
                            open_until=sh.open_until,
                        )
                        delivered_pins.add(p.id)
                        active_pins.pop(p.id, None)

            vehicles[veh.id] = Vehicle(
                id=veh.id,
                name=veh.name,
                capacity=veh.capacity,
                lat=cur_lat,
                lng=cur_lng,
                hotspot_id=cur_loc_id,
                onboard=tuple(onboard),
                status="EN_ROUTE" if onboard else "IDLE",
            )

    waits: list[float] = []
    unserved_people = 0
    total_people = sum(e.pin.headcount for e in events)
    for ev in events:
        pid = ev.pin.id
        if pid in picked_up_at:
            waits.append(float(max(0, picked_up_at[pid] - ev.arrival_min)))
        else:
            unserved_people += ev.pin.headcount

    mean_wait = sum(waits) / len(waits) if waits else 0.0
    worst_wait = max(waits) if waits else 0.0

    return NightStats(
        seed=seed,
        total_pins=len(events),
        total_people=total_people,
        mean_wait_min=mean_wait,
        worst_wait_min=worst_wait,
        unserved_people=unserved_people,
        km_driven=km_driven,
        solve_ms_samples=tuple(solve_ms_samples),
    )
