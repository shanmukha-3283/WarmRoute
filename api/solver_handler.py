"""DynamoDB Stream-triggered solver Lambda handler."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from api.common import (
    city_pk,
    ensure_city_initialized,
    from_dynamodb,
    get_table,
    load_city_items,
    load_hotspots_map,
    load_static_json,
    now_iso,
)
from solver import (
    CityConfig,
    Pin,
    Shelter,
    Vehicle,
    generate_explanations,
    solve_pdp,
)


def _parse_age_seconds(reported_at: str, now_dt: datetime) -> int:
    if not reported_at:
        return 0
    try:
        dt = datetime.fromisoformat(reported_at.replace("Z", "+00:00"))
        return max(0, int((now_dt - dt).total_seconds()))
    except ValueError:
        return 0


def run_solve_for_city(table=None, city_id: str | None = None) -> dict[str, Any]:
    """Load city state from DynamoDB, solve PDP, and conditionally store new PLAN."""
    tbl = table or get_table()
    ensure_city_initialized(tbl, city_id)
    pk = city_pk(city_id)

    raw_cfg = load_static_json("config.json")
    cfg = CityConfig(
        city_id=raw_cfg.get("cityId", "delhi"),
        speed_kmh=float(raw_cfg.get("speedKmh", 25.0)),
        detour_factor=float(raw_cfg.get("detourFactor", 1.3)),
        pickup_service_sec=int(raw_cfg.get("pickupServiceSec", 300)),
        dropoff_service_sec=int(raw_cfg.get("dropoffServiceSec", 180)),
        horizon_sec=int(raw_cfg.get("horizonSec", 36000)),
    )
    hotspots = load_hotspots_map()

    items = load_city_items(tbl, city_id)
    meta_version = 0
    prev_plan: dict[str, Any] | None = None
    pins: list[Pin] = []
    vehicles: list[Vehicle] = []
    shelters: list[Shelter] = []

    now_dt = datetime.now(timezone.utc)

    for item in items:
        sk = str(item.get("sk", ""))
        if sk == "META":
            meta_version = int(item.get("lastPlanVersion", 0))
        elif sk == "PLAN":
            prev_plan = item
        elif sk.startswith("PIN#"):
            status = str(item.get("status", "OPEN"))
            if status in ("OPEN", "ASSIGNED", "PICKED_UP"):
                hid = str(item.get("hotspotId", ""))
                hs = hotspots.get(hid)
                if not hs:
                    continue
                pins.append(
                    Pin(
                        id=str(item.get("id", sk.removeprefix("PIN#"))),
                        hotspot_id=hid,
                        lat=float(hs["lat"]),
                        lng=float(hs["lng"]),
                        headcount=int(item.get("headcount", 1)),
                        urgency=int(item.get("urgency", 2)),
                        status=status,
                        reported_at=str(item.get("reportedAt", "")),
                        age_seconds=_parse_age_seconds(
                            str(item.get("reportedAt", "")), now_dt
                        ),
                    )
                )
        elif sk.startswith("VEH#"):
            vehicles.append(
                Vehicle(
                    id=str(item.get("id", sk.removeprefix("VEH#"))),
                    name=str(item.get("name", "")),
                    capacity=int(item.get("capacity", 6)),
                    lat=float(item.get("lat", 28.6358)),
                    lng=float(item.get("lng", 77.2245)),
                    hotspot_id=str(item.get("hotspotId", "")),
                    onboard=tuple(str(p) for p in item.get("onboard", [])),
                    status=str(item.get("status", "IDLE")),
                )
            )
        elif sk.startswith("SHELTER#"):
            shelters.append(
                Shelter(
                    id=str(item.get("id", sk.removeprefix("SHELTER#"))),
                    name=str(item.get("name", "")),
                    lat=float(item.get("lat", 28.6358)),
                    lng=float(item.get("lng", 77.2245)),
                    beds_free=int(item.get("bedsFree", 0)),
                    beds_total=int(item.get("bedsTotal", 0)),
                    open_until=str(item.get("openUntil", "")),
                )
            )

    vehicles.sort(key=lambda v: v.id)
    shelters.sort(key=lambda s: s.id)

    plan_result = solve_pdp(
        pins=pins,
        vehicles=vehicles,
        shelters=shelters,
        config=cfg,
        previous_plan=prev_plan,
        time_limit_seconds=1 if len(pins) <= 25 else 2,
    )
    plan_result.explanations = generate_explanations(
        prev_plan, plan_result, pins, vehicles, reference_time=now_dt
    )

    new_version = meta_version + 1
    try:
        tbl.update_item(
            Key={"pk": pk, "sk": "META"},
            UpdateExpression="SET lastPlanVersion = :nv",
            ConditionExpression="lastPlanVersion = :cv",
            ExpressionAttributeValues={":nv": new_version, ":cv": meta_version},
        )
    except tbl.meta.client.exceptions.ConditionalCheckFailedException:
        # Another solve incremented version concurrently; abort write cleanly
        return {"skipped": True, "reason": "version_conflict"}

    plan_payload = plan_result.to_dict()
    plan_item = {
        "pk": pk,
        "sk": "PLAN",
        "version": new_version,
        "createdAt": now_iso(),
        **plan_payload,
    }
    tbl.put_item(Item=plan_item)
    return from_dynamodb(plan_item)


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Lambda entrypoint invoked by DynamoDB Stream event source mapping."""
    records = event.get("Records") or []
    if not records:
        return {"processed": 0}

    result = run_solve_for_city()
    return {"processed": len(records), "planVersion": result.get("version")}
