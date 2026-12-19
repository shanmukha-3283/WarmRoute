"""Two-stage WarmRoute solver: CP-SAT shelter assignment + OR-Tools PDP routing."""

from __future__ import annotations

import time
from typing import Any

from ortools.constraint_solver import pywrapcp, routing_enums_pb2
from ortools.sat.python import cp_model

from .greedy import solve_greedy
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


def assign_shelters(
    pins: list[Pin],
    shelters: list[Shelter],
    cfg: CityConfig,
    required_pin_ids: set[str] | None = None,
    matrix: TravelMatrix | None = None,
) -> tuple[dict[str, Shelter], dict[str, str]]:
    """Stage 1: assign pins to shelters respecting bedsFree via CP-SAT."""
    required = required_pin_ids or set()
    if not pins or not shelters:
        return {}, {p.id: "no_beds" for p in pins}

    model = cp_model.CpModel()
    x: dict[tuple[int, int], cp_model.IntVar] = {}
    served: dict[int, cp_model.IntVar] = {}

    for i, pin in enumerate(pins):
        opts: list[cp_model.IntVar] = []
        for j, shelter in enumerate(shelters):
            if pin.headcount <= shelter.beds_free:
                var = model.NewBoolVar(f"x_{i}_{j}")
                x[(i, j)] = var
                opts.append(var)
        s_var = model.NewBoolVar(f"served_{i}")
        served[i] = s_var
        if opts:
            model.Add(sum(opts) == s_var)
        else:
            model.Add(s_var == 0)

    for j, shelter in enumerate(shelters):
        terms = [
            pins[i].headcount * x[(i, j)]
            for i in range(len(pins))
            if (i, j) in x
        ]
        if terms:
            model.Add(sum(terms) <= shelter.beds_free)

    # Objective: maximize served pins weighted strongly by urgency (required onboard > 3 > 2 > 1),
    # then minimize urgency-weighted pin-to-shelter travel seconds.
    obj_terms = []
    for i, pin in enumerate(pins):
        req_boost = 100 if pin.id in required else 1
        drop_penalty = 1_000_000 * req_boost * (10 ** (pin.urgency - 1)) * pin.headcount
        obj_terms.append(drop_penalty * (1 - served[i]))
        for j, shelter in enumerate(shelters):
            if (i, j) in x:
                secs = (
                    matrix.lookup(
                        pin.hotspot_id,
                        shelter.id,
                        pin.lat,
                        pin.lng,
                        shelter.lat,
                        shelter.lng,
                        cfg.speed_kmh,
                        cfg.detour_factor,
                    )
                    if matrix
                    else travel_seconds(
                        pin.lat,
                        pin.lng,
                        shelter.lat,
                        shelter.lng,
                        cfg.speed_kmh,
                        cfg.detour_factor,
                    )
                )
                mismatch_penalty = 0 if shelter.supports_needs(pin.needs) else 150_000
                obj_terms.append((pin.urgency * secs + mismatch_penalty) * x[(i, j)])

    model.Minimize(sum(obj_terms))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 0.5
    status = solver.Solve(model)

    assigned: dict[str, Shelter] = {}
    unserved: dict[str, str] = {}

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {}, {p.id: "no_beds" for p in pins}

    for i, pin in enumerate(pins):
        placed = False
        for j, shelter in enumerate(shelters):
            if (i, j) in x and solver.Value(x[(i, j)]) == 1:
                assigned[pin.id] = shelter
                placed = True
                break
        if not placed:
            unserved[pin.id] = "no_beds"

    return assigned, unserved


def solve_pdp(
    pins: list[Pin],
    vehicles: list[Vehicle],
    shelters: list[Shelter],
    config: CityConfig | None = None,
    previous_plan: dict[str, Any] | None = None,
    time_limit_seconds: int = 2,
    travel_matrix: TravelMatrix | None = None,
) -> PlanResult:
    """Solve WarmRoute pickup-and-delivery routing with OR-Tools, falling back to greedy."""
    t0 = time.perf_counter()
    cfg = config or CityConfig()
    matrix = travel_matrix or TravelMatrix.from_file()

    active_vehicles = [v for v in vehicles if v.status != "OFFLINE" and v.capacity > 0]
    pin_by_id = {p.id: p for p in pins}

    onboard_to_veh: dict[str, int] = {}
    onboard_pins: list[Pin] = []
    for v_idx, v in enumerate(active_vehicles):
        for pid in v.onboard:
            if pid in pin_by_id and pid not in onboard_to_veh:
                onboard_to_veh[pid] = v_idx
                onboard_pins.append(pin_by_id[pid])

    open_pins = [
        p
        for p in pins
        if p.id not in onboard_to_veh
        and p.status in ("OPEN", "ASSIGNED")
        and p.headcount > 0
    ]

    all_active_pins = onboard_pins + open_pins
    if not all_active_pins or not active_vehicles:
        unserved_reasons = {p.id: "no_vehicles" for p in open_pins}
        routes = [VehicleRoute(vehicle_id=v.id, total_minutes=0, stops=()) for v in vehicles]
        return PlanResult(
            routes=routes,
            unserved=sorted(unserved_reasons.keys()),
            metrics=PlanMetrics(
                objective=sum(3600 * p.urgency * p.headcount for p in open_pins),
                solve_ms=max(1, int(round((time.perf_counter() - t0) * 1000))),
                unserved_count=len(unserved_reasons),
                total_travel_minutes=0,
                route_churn=0,
            ),
            explanations=[],
            unserved_reasons=unserved_reasons,
        )

    # Stage 1: shelter assignment respecting bedsFree
    shelter_map, unserved_reasons = assign_shelters(
        all_active_pins,
        shelters,
        cfg,
        required_pin_ids=set(onboard_to_veh.keys()),
        matrix=matrix,
    )

    routable_onboard = [p for p in onboard_pins if p.id in shelter_map]
    routable_open = [p for p in open_pins if p.id in shelter_map]

    if not routable_onboard and not routable_open:
        routes = [VehicleRoute(vehicle_id=v.id, total_minutes=0, stops=()) for v in vehicles]
        unserved = sorted(unserved_reasons.keys())
        return PlanResult(
            routes=routes,
            unserved=unserved,
            metrics=PlanMetrics(
                objective=sum(3600 * pin_by_id[pid].urgency * pin_by_id[pid].headcount for pid in unserved),
                solve_ms=max(1, int(round((time.perf_counter() - t0) * 1000))),
                unserved_count=len(unserved),
                total_travel_minutes=0,
                route_churn=0,
            ),
            explanations=[],
            unserved_reasons=unserved_reasons,
        )

    # Stage 2: OR-Tools Routing node layout
    # Node 0 = virtual open-end depot (0 travel from any node to 0)
    # Nodes 1..V = vehicle start locations
    # Subsequent nodes: onboard deliveries, then (pickup, delivery) pairs for open pins
    coords: list[tuple[float, float]] = [(0.0, 0.0)]
    node_loc_ids: list[str | None] = [None]
    demands: list[int] = [0]
    service_secs: list[int] = [0]
    node_meta: list[tuple[str, str, str]] = [("depot", "", "")]

    starts: list[int] = []
    ends: list[int] = []
    for v in active_vehicles:
        starts.append(len(coords))
        ends.append(0)
        coords.append((v.lat, v.lng))
        node_loc_ids.append(v.hotspot_id or None)
        demands.append(0)
        service_secs.append(0)
        node_meta.append(("start", v.id, ""))

    onboard_delivery_nodes: list[tuple[int, Pin, Shelter, int]] = []
    for p in routable_onboard:
        sh = shelter_map[p.id]
        d_node = len(coords)
        coords.append((sh.lat, sh.lng))
        node_loc_ids.append(sh.id)
        demands.append(-p.headcount)
        service_secs.append(cfg.dropoff_service_sec)
        node_meta.append(("dropoff", p.id, sh.id))
        onboard_delivery_nodes.append((d_node, p, sh, onboard_to_veh[p.id]))

    pair_nodes: list[tuple[int, int, Pin, Shelter]] = []
    pickup_node_by_pin: dict[str, int] = {}
    delivery_node_by_pin: dict[str, int] = {}
    for p in routable_open:
        sh = shelter_map[p.id]
        p_node = len(coords)
        coords.append((p.lat, p.lng))
        node_loc_ids.append(p.hotspot_id)
        demands.append(p.headcount)
        service_secs.append(cfg.pickup_service_sec)
        node_meta.append(("pickup", p.id, p.hotspot_id))

        d_node = len(coords)
        coords.append((sh.lat, sh.lng))
        node_loc_ids.append(sh.id)
        demands.append(-p.headcount)
        service_secs.append(cfg.dropoff_service_sec)
        node_meta.append(("dropoff", p.id, sh.id))

        pair_nodes.append((p_node, d_node, p, sh))
        pickup_node_by_pin[p.id] = p_node
        delivery_node_by_pin[p.id] = d_node

    num_nodes = len(coords)
    num_vehicles = len(active_vehicles)

    # Precompute integer travel matrix (in seconds)
    travel_matrix_grid = [[0] * num_nodes for _ in range(num_nodes)]
    for i in range(1, num_nodes):
        lat1, lng1 = coords[i]
        for j in range(1, num_nodes):
            if i != j:
                lat2, lng2 = coords[j]
                travel_matrix_grid[i][j] = matrix.lookup(
                    node_loc_ids[i],
                    node_loc_ids[j],
                    lat1,
                    lng1,
                    lat2,
                    lng2,
                    cfg.speed_kmh,
                    cfg.detour_factor,
                )

    manager = pywrapcp.RoutingIndexManager(num_nodes, num_vehicles, starts, ends)
    routing = pywrapcp.RoutingModel(manager)

    def transit_callback(from_index: int, to_index: int) -> int:
        from_node = manager.IndexToNode(from_index)
        to_node = manager.IndexToNode(to_index)
        if to_node == 0:
            return 0
        return travel_matrix_grid[from_node][to_node]

    transit_cb_idx = routing.RegisterTransitCallback(transit_callback)
    routing.SetArcCostEvaluatorOfAllVehicles(transit_cb_idx)

    # Time dimension (travel + service time at from_node)
    def time_callback(from_index: int, to_index: int) -> int:
        from_node = manager.IndexToNode(from_index)
        to_node = manager.IndexToNode(to_index)
        if to_node == 0:
            return service_secs[from_node]
        return service_secs[from_node] + travel_matrix_grid[from_node][to_node]

    time_cb_idx = routing.RegisterTransitCallback(time_callback)
    routing.AddDimension(
        time_cb_idx,
        cfg.horizon_sec,  # allow waiting if needed
        cfg.horizon_sec,
        True,
        "Time",
    )
    time_dim = routing.GetDimensionOrDie("Time")
    for v_idx in range(num_vehicles):
        time_dim.SetSpanCostCoefficientForVehicle(1, v_idx)

    # Capacity dimension
    def demand_callback(from_index: int) -> int:
        return demands[manager.IndexToNode(from_index)]

    demand_cb_idx = routing.RegisterUnaryTransitCallback(demand_callback)
    routing.AddDimensionWithVehicleCapacity(
        demand_cb_idx,
        0,
        [v.capacity for v in active_vehicles],
        False,
        "Capacity",
    )
    cap_dim = routing.GetDimensionOrDie("Capacity")
    for v_idx, v in enumerate(active_vehicles):
        initial_load = sum(
            p.headcount for (_, p, _, owner_idx) in onboard_delivery_nodes if owner_idx == v_idx
        )
        cap_dim.CumulVar(routing.Start(v_idx)).SetValue(min(initial_load, v.capacity))

    # Lock onboard deliveries to their carrying vehicle
    for d_node, p, _sh, owner_idx in onboard_delivery_nodes:
        d_idx = manager.NodeToIndex(d_node)
        routing.VehicleVar(d_idx).SetValues([owner_idx, -1])
        # Onboard passengers must be delivered (very high penalty if dropped)
        routing.AddDisjunction([d_idx], 10_000_000 * p.headcount)

    # Track previous vehicle assignment for stability bias when re-solving
    prev_pin_vehicle: dict[str, str] = {}
    if previous_plan:
        for pr in previous_plan.get("routes", []):
            pvid = str(pr.get("vehicleId", ""))
            for s in pr.get("stops", []):
                if s.get("type") == "pickup":
                    prev_pin_vehicle[str(s.get("pinId", ""))] = pvid

    # Pickup-delivery pairs with paired optional disjunctions
    solver_inst = routing.solver()
    for p_node, d_node, p, _sh in pair_nodes:
        p_idx = manager.NodeToIndex(p_node)
        d_idx = manager.NodeToIndex(d_node)
        routing.AddPickupAndDelivery(p_idx, d_idx)
        solver_inst.Add(routing.VehicleVar(p_idx) == routing.VehicleVar(d_idx))
        solver_inst.Add(time_dim.CumulVar(p_idx) <= time_dim.CumulVar(d_idx))

        # Scale penalty sharply by urgency & cold-risk so no pickup is dropped just to avoid a detour.
        urgency_scale = 1 if p.urgency == 1 else (10 if p.urgency == 2 else 100)
        wait_factor = 1.0 + min(2.0, max(0, p.age_seconds) / 1500.0)
        cold_risk = p.cold_risk_score()
        risk_factor = 1.0 + (cold_risk / 100.0)
        penalty = int(250_000 * urgency_scale * p.headcount * wait_factor * risk_factor)
        routing.AddDisjunction([p_idx], penalty)
        routing.AddDisjunction([d_idx], 0)
        solver_inst.Add(routing.ActiveVar(p_idx) == routing.ActiveVar(d_idx))

        # Urgency- and Cold-Risk-weighted soft pickup wait bounds across ALL tiers
        # so OR-Tools picks up vulnerable/waiting people early instead of deferring them.
        if p.urgency == 3:
            soft_limit = max(0, 1200 - p.age_seconds)
            wait_weight = int(round(16 * risk_factor))
        elif p.urgency == 2:
            soft_limit = max(0, 2100 - p.age_seconds)
            wait_weight = int(round(6 * risk_factor))
        else:
            soft_limit = max(0, 3000 - p.age_seconds)
            wait_weight = int(round(2 * risk_factor))
        time_dim.SetCumulVarSoftUpperBound(p_idx, soft_limit, wait_weight)

    # Search parameters
    search_params = pywrapcp.DefaultRoutingSearchParameters()
    search_params.first_solution_strategy = (
        routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    )
    search_params.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    )
    search_params.time_limit.seconds = max(1, int(time_limit_seconds))

    # Compute greedy baseline (<1ms) to warm-start OR-Tools and enforce never-worse guarantee.
    greedy_plan = solve_greedy(pins, vehicles, shelters, cfg, travel_matrix=matrix)
    greedy_dict = greedy_plan.to_dict()

    def _build_warm_indices(seed_plan: dict[str, Any]) -> list[list[int]]:
        veh_id_to_idx = {v.id: idx for idx, v in enumerate(active_vehicles)}
        warm_routes: list[list[int]] = [[] for _ in range(num_vehicles)]
        used_nodes: set[int] = set()
        for pr in seed_plan.get("routes", []):
            v_idx = veh_id_to_idx.get(str(pr.get("vehicleId", "")))
            if v_idx is None:
                continue
            for stop in pr.get("stops", []):
                pid = str(stop.get("pinId", ""))
                stype = stop.get("type")
                node = (
                    pickup_node_by_pin.get(pid)
                    if stype == "pickup"
                    else delivery_node_by_pin.get(pid)
                )
                if node is not None and node not in used_nodes:
                    if stype == "pickup" and delivery_node_by_pin.get(pid) is None:
                        continue
                    warm_routes[v_idx].append(node)
                    used_nodes.add(node)

        warm_idx: list[list[int]] = [[] for _ in range(num_vehicles)]
        for v_idx in range(num_vehicles):
            nodes_set = set(warm_routes[v_idx])
            filtered = [
                n
                for n in warm_routes[v_idx]
                if (
                    node_meta[n][0] == "pickup"
                    and delivery_node_by_pin.get(node_meta[n][1]) in nodes_set
                )
                or (
                    node_meta[n][0] == "dropoff"
                    and pickup_node_by_pin.get(node_meta[n][1]) in nodes_set
                )
            ]
            warm_idx[v_idx] = [manager.NodeToIndex(n) for n in filtered]
        return warm_idx

    # Prefer greedy warm-start when previous_plan omits new pins or doesn't exist;
    # fall back to previous_plan for route stability when it covers the full active set.
    solution = None
    seed_candidates: list[dict[str, Any]] = []
    if previous_plan:
        seed_candidates.append(previous_plan)
    seed_candidates.append(greedy_dict)

    routing.CloseModelWithParameters(search_params)
    for seed_plan in seed_candidates:
        warm_indices = _build_warm_indices(seed_plan)
        if not any(warm_indices):
            continue
        initial_assignment = routing.ReadAssignmentFromRoutes(warm_indices, True)
        if initial_assignment is not None:
            solution = routing.SolveFromAssignmentWithParameters(
                initial_assignment, search_params
            )
            if solution is not None:
                break

    if solution is None:
        solution = routing.SolveWithParameters(search_params)

    if solution is None:
        return greedy_plan

    # Extract routes from OR-Tools solution
    veh_routes_map: dict[str, VehicleRoute] = {}
    total_travel_min = 0
    served_open_pins: set[str] = set()

    for v_idx, v in enumerate(active_vehicles):
        index = routing.Start(v_idx)
        stops: list[Stop] = []
        last_time_sec = 0
        while not routing.IsEnd(index):
            node = manager.IndexToNode(index)
            kind, pid, loc_id = node_meta[node]
            arrival_sec = solution.Min(time_dim.CumulVar(index))
            load_val = solution.Value(cap_dim.CumulVar(index)) + demands[node]
            if kind == "pickup":
                served_open_pins.add(pid)
                stops.append(
                    Stop(
                        type="pickup",
                        pin_id=pid,
                        hotspot_id=loc_id,
                        eta_minutes=max(0, round(arrival_sec / 60)),
                        load_after=max(0, load_val),
                    )
                )
                last_time_sec = arrival_sec + cfg.pickup_service_sec
            elif kind == "dropoff":
                stops.append(
                    Stop(
                        type="dropoff",
                        pin_id=pid,
                        shelter_id=loc_id,
                        eta_minutes=max(0, round(arrival_sec / 60)),
                        load_after=max(0, load_val),
                    )
                )
                last_time_sec = arrival_sec + cfg.dropoff_service_sec
            index = solution.Value(routing.NextVar(index))

        veh_total_min = round(last_time_sec / 60)
        total_travel_min += veh_total_min
        veh_routes_map[v.id] = VehicleRoute(
            vehicle_id=v.id, total_minutes=veh_total_min, stops=tuple(stops)
        )

    for p in routable_open:
        if p.id not in served_open_pins:
            unserved_reasons[p.id] = "capacity_or_time"

    routes = [
        veh_routes_map.get(v.id, VehicleRoute(vehicle_id=v.id, total_minutes=0, stops=()))
        for v in vehicles
    ]
    unserved = sorted(unserved_reasons.keys())
    solve_ms = max(1, int(round((time.perf_counter() - t0) * 1000)))

    # Never-worse-than-greedy safety guard on served count:
    # if greedy serves strictly more people without failing capacity, adopt greedy.
    unserved_people = sum(pin_by_id[pid].headcount for pid in unserved if pid in pin_by_id)
    greedy_unserved_people = sum(
        pin_by_id[pid].headcount for pid in greedy_plan.unserved if pid in pin_by_id
    )
    if greedy_unserved_people < unserved_people:
        new_sig_g = {
            r.vehicle_id: tuple(f"{s.type}:{s.pin_id}" for s in r.stops) for r in greedy_plan.routes
        }
        prev_sig_g = route_signature(previous_plan)
        churn_g = sum(1 for vid, seq in new_sig_g.items() if prev_sig_g and prev_sig_g.get(vid) != seq)
        return PlanResult(
            routes=greedy_plan.routes,
            unserved=greedy_plan.unserved,
            metrics=PlanMetrics(
                objective=greedy_plan.metrics.objective,
                solve_ms=solve_ms,
                unserved_count=greedy_plan.metrics.unserved_count,
                total_travel_minutes=greedy_plan.metrics.total_travel_minutes,
                route_churn=churn_g,
            ),
            explanations=[],
            unserved_reasons=greedy_plan.unserved_reasons,
        )

    new_sig = {r.vehicle_id: tuple(f"{s.type}:{s.pin_id}" for s in r.stops) for r in routes}
    prev_sig = route_signature(previous_plan)
    churn = sum(1 for vid, seq in new_sig.items() if prev_sig and prev_sig.get(vid) != seq)

    return PlanResult(
        routes=routes,
        unserved=unserved,
        metrics=PlanMetrics(
            objective=int(solution.ObjectiveValue()),
            solve_ms=solve_ms,
            unserved_count=len(unserved),
            total_travel_minutes=total_travel_min,
            route_churn=churn,
        ),
        explanations=[],
        unserved_reasons=unserved_reasons,
    )
