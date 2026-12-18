"""Acceptance tests for WarmRoute solver, greedy baseline, and explanations."""

from __future__ import annotations

import json
import random
import time
from datetime import datetime, timezone
from pathlib import Path

from solver import (
    CityConfig,
    Pin,
    PlanResult,
    Shelter,
    Vehicle,
    generate_explanations,
    solve_greedy,
    solve_pdp,
)

DATA_DIR = Path(__file__).resolve().parents[2] / "data"


def _load_delhi_fixtures() -> tuple[list[dict], list[Shelter], list[Vehicle]]:
    hotspots = json.loads((DATA_DIR / "hotspots.json").read_text(encoding="utf-8"))
    raw_shelters = json.loads((DATA_DIR / "shelters.json").read_text(encoding="utf-8"))
    raw_vehicles = json.loads((DATA_DIR / "vehicles.json").read_text(encoding="utf-8"))
    hs_map = {h["id"]: h for h in hotspots}

    shelters = [
        Shelter(
            id=s["id"],
            name=s["name"],
            lat=s["lat"],
            lng=s["lng"],
            beds_free=s["beds"],
            beds_total=s["beds"],
            open_until=s["openUntil"],
            tags=tuple(s.get("tags", ["general"])),
        )
        for s in raw_shelters
    ]
    vehicles = [
        Vehicle(
            id=v["id"],
            name=v["name"],
            capacity=v["capacity"],
            lat=hs_map[v["depotHotspotId"]]["lat"],
            lng=hs_map[v["depotHotspotId"]]["lng"],
            hotspot_id=v["depotHotspotId"],
            onboard=(),
            status="IDLE",
        )
        for v in raw_vehicles
    ]
    return hotspots, shelters, vehicles


def _assert_valid_plan(
    plan: PlanResult,
    pins: list[Pin],
    vehicles: list[Vehicle],
    shelters: list[Shelter],
) -> None:
    pin_map = {p.id: p for p in pins}
    veh_map = {v.id: v for v in vehicles}
    shelter_beds_used = {s.id: 0 for s in shelters}

    for route in plan.routes:
        veh = veh_map[route.vehicle_id]
        load = sum(pin_map[pid].headcount for pid in veh.onboard if pid in pin_map)
        assert load <= veh.capacity
        picked: dict[str, int] = {}
        last_eta = 0

        for idx, stop in enumerate(route.stops):
            assert stop.eta_minutes >= last_eta
            last_eta = stop.eta_minutes
            pin = pin_map[stop.pin_id]

            if stop.type == "pickup":
                assert stop.pin_id not in veh.onboard
                assert stop.pin_id not in picked
                load += pin.headcount
                picked[stop.pin_id] = idx
                assert load <= veh.capacity
                assert stop.load_after == load
            elif stop.type == "dropoff":
                if stop.pin_id not in veh.onboard:
                    assert stop.pin_id in picked
                    assert picked[stop.pin_id] < idx
                load -= pin.headcount
                assert load >= 0
                assert stop.load_after == load
                assert stop.shelter_id in shelter_beds_used
                shelter_beds_used[stop.shelter_id] += pin.headcount
            else:
                raise AssertionError(f"Unknown stop type: {stop.type}")

        # Every picked pin on this route must be dropped off on this same route
        dropped_ids = {s.pin_id for s in route.stops if s.type == "dropoff"}
        for pid in picked:
            assert pid in dropped_ids

    for shelter in shelters:
        assert shelter_beds_used[shelter.id] <= shelter.beds_free


def test_capacity_precedence_and_beds_with_onboard() -> None:
    hotspots, shelters, vehicles = _load_delhi_fixtures()
    # Put one onboard pin on V1
    onboard_pin = Pin(
        id="P_ONBOARD",
        hotspot_id=hotspots[0]["id"],
        lat=hotspots[0]["lat"],
        lng=hotspots[0]["lng"],
        headcount=3,
        urgency=2,
        status="PICKED_UP",
    )
    vehicles[0] = Vehicle(
        id=vehicles[0].id,
        name=vehicles[0].name,
        capacity=vehicles[0].capacity,
        lat=vehicles[0].lat,
        lng=vehicles[0].lng,
        hotspot_id=vehicles[0].hotspot_id,
        onboard=("P_ONBOARD",),
        status="EN_ROUTE",
    )

    pins = [onboard_pin]
    for i in range(12):
        hs = hotspots[(i * 3) % len(hotspots)]
        pins.append(
            Pin(
                id=f"P{i:02d}",
                hotspot_id=hs["id"],
                lat=hs["lat"],
                lng=hs["lng"],
                headcount=(i % 3) + 1,
                urgency=(i % 3) + 1,
                status="OPEN",
            )
        )

    pdp_plan = solve_pdp(pins, vehicles, shelters, CityConfig(), time_limit_seconds=2)
    greedy_plan = solve_greedy(pins, vehicles, shelters, CityConfig())

    _assert_valid_plan(pdp_plan, pins, vehicles, shelters)
    _assert_valid_plan(greedy_plan, pins, vehicles, shelters)

    # Onboard pin must be dropped off by V1
    v1_route = next(r for r in pdp_plan.routes if r.vehicle_id == "V1")
    assert any(s.type == "dropoff" and s.pin_id == "P_ONBOARD" for s in v1_route.stops)


def test_overload_drops_lowest_urgency_first() -> None:
    hotspots, _, _ = _load_delhi_fixtures()
    # Tight shelter capacity: only 6 beds total for 12 people
    tight_shelters = [
        Shelter(
            id="S1",
            name="Test Shelter",
            lat=hotspots[0]["lat"],
            lng=hotspots[0]["lng"],
            beds_free=6,
            beds_total=6,
        )
    ]
    two_vans = [
        Vehicle(
            id="V1",
            name="Van 1",
            capacity=6,
            lat=hotspots[0]["lat"],
            lng=hotspots[0]["lng"],
        )
    ]
    pins = [
        Pin("P_LOW_1", hotspots[1]["id"], hotspots[1]["lat"], hotspots[1]["lng"], 3, 1),
        Pin("P_LOW_2", hotspots[2]["id"], hotspots[2]["lat"], hotspots[2]["lng"], 3, 1),
        Pin("P_HIGH_1", hotspots[3]["id"], hotspots[3]["lat"], hotspots[3]["lng"], 3, 3),
        Pin("P_HIGH_2", hotspots[4]["id"], hotspots[4]["lat"], hotspots[4]["lng"], 3, 3),
    ]
    plan = solve_pdp(pins, two_vans, tight_shelters, CityConfig(), time_limit_seconds=2)
    _assert_valid_plan(plan, pins, two_vans, tight_shelters)
    assert set(plan.unserved) == {"P_LOW_1", "P_LOW_2"}

    greedy = solve_greedy(pins, two_vans, tight_shelters, CityConfig())
    _assert_valid_plan(greedy, pins, two_vans, tight_shelters)


def test_40_pins_5_vehicles_under_3_seconds() -> None:
    hotspots, shelters, vehicles = _load_delhi_fixtures()
    # Add 5th vehicle and bump shelter beds to 160 so all 40 pins can be routed
    five_vehicles = list(vehicles) + [
        Vehicle(
            id="V5",
            name="Van Echo",
            capacity=8,
            lat=hotspots[10]["lat"],
            lng=hotspots[10]["lng"],
            hotspot_id=hotspots[10]["id"],
        )
    ]
    large_shelters = [
        Shelter(s.id, s.name, s.lat, s.lng, beds_free=40, beds_total=40)
        for s in shelters
    ]
    rng = random.Random(42)
    pins = []
    for i in range(40):
        hs = hotspots[i % len(hotspots)]
        pins.append(
            Pin(
                id=f"P40_{i:02d}",
                hotspot_id=hs["id"],
                lat=hs["lat"],
                lng=hs["lng"],
                headcount=rng.randint(1, 3),
                urgency=rng.randint(1, 3),
            )
        )

    t0 = time.perf_counter()
    plan = solve_pdp(pins, five_vehicles, large_shelters, CityConfig(), time_limit_seconds=2)
    elapsed = time.perf_counter() - t0
    assert elapsed <= 3.0, f"40-pin solve took {elapsed:.2f}s (> 3.0s)"
    _assert_valid_plan(plan, pins, five_vehicles, large_shelters)

    greedy = solve_greedy(pins, five_vehicles, large_shelters, CityConfig())
    _assert_valid_plan(greedy, pins, five_vehicles, large_shelters)


def test_adding_one_low_urgency_pin_changes_at_most_one_route() -> None:
    hotspots, shelters, vehicles = _load_delhi_fixtures()
    # 4 pins placed cleanly near each van's depot
    depot_indices = [0, 5, 20, 3]
    base_pins = [
        Pin(
            id=f"BASE_{i}",
            hotspot_id=hotspots[idx]["id"],
            lat=hotspots[idx]["lat"],
            lng=hotspots[idx]["lng"],
            headcount=2,
            urgency=2,
        )
        for i, idx in enumerate(depot_indices)
    ]
    plan1 = solve_pdp(base_pins, vehicles, shelters, CityConfig(), time_limit_seconds=1)
    _assert_valid_plan(plan1, base_pins, vehicles, shelters)

    extra_pin = Pin(
        id="EXTRA_LOW",
        hotspot_id=hotspots[1]["id"],
        lat=hotspots[1]["lat"],
        lng=hotspots[1]["lng"],
        headcount=1,
        urgency=1,
    )
    plan2 = solve_pdp(
        base_pins + [extra_pin],
        vehicles,
        shelters,
        CityConfig(),
        previous_plan=plan1.to_dict(),
        time_limit_seconds=1,
    )
    _assert_valid_plan(plan2, base_pins + [extra_pin], vehicles, shelters)
    assert plan2.metrics.route_churn <= 1


def test_explanations_include_exact_etas() -> None:
    hotspots, shelters, vehicles = _load_delhi_fixtures()
    p1 = Pin("PIN_AAA111", hotspots[0]["id"], hotspots[0]["lat"], hotspots[0]["lng"], 2, 3)
    p2 = Pin("PIN_BBB222", hotspots[2]["id"], hotspots[2]["lat"], hotspots[2]["lng"], 2, 1)

    plan1 = solve_pdp([p1], vehicles, shelters, CityConfig(), time_limit_seconds=1)
    plan2 = solve_pdp(
        [p1, p2],
        vehicles,
        shelters,
        CityConfig(),
        previous_plan=plan1.to_dict(),
        time_limit_seconds=1,
    )
    ref = datetime(2026, 12, 19, 17, 0, 0, tzinfo=timezone.utc)
    explanations = generate_explanations(
        plan1.to_dict(), plan2, [p1, p2], vehicles, reference_time=ref
    )
    assert explanations
    # Every assigned pin explanation must cite the exact ETA minutes from plan2
    pickup_etas = {
        s.pin_id: s.eta_minutes
        for r in plan2.routes
        for s in r.stops
        if s.type == "pickup"
    }
    for exp in explanations:
        if exp.kind in ("assigned", "reassigned", "delayed") and exp.pin_id in pickup_etas:
            assert f"{pickup_etas[exp.pin_id]} min" in exp.text


def test_shelter_eligibility_tags_and_cold_risk_score() -> None:
    hotspots, _, vehicles = _load_delhi_fixtures()
    gen_shelter = Shelter("S_GEN", "General Shelter", 28.6139, 77.2090, beds_free=10, beds_total=10, tags=("general",))
    med_shelter = Shelter("S_MED", "Medical Shelter", 28.6900, 77.2800, beds_free=10, beds_total=10, tags=("general", "medical"))

    med_pin = Pin(
        "PIN_MED",
        hotspots[0]["id"],
        28.6140,
        77.2091,
        headcount=2,
        urgency=3,
        age_seconds=2400,
        needs=("medical",),
    )
    assert med_pin.cold_risk_score(ambient_temp_c=5.0) >= 85
    plan = solve_pdp([med_pin], vehicles, [gen_shelter, med_shelter], CityConfig(), time_limit_seconds=1)
    dropoffs = [s for r in plan.routes for s in r.stops if s.type == "dropoff" and s.pin_id == "PIN_MED"]
    assert dropoffs and dropoffs[0].shelter_id == "S_MED"
