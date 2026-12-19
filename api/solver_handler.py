"""DynamoDB Stream-triggered solver Lambda handler with EventBridge, SNS, and CloudWatch."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from api.common import (
    CITY_ID,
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
from solver.travel import TravelMatrix

EVENT_BUS_NAME = os.environ.get("EVENT_BUS_NAME", "")
ALERT_TOPIC_ARN = os.environ.get("ALERT_TOPIC_ARN", "")

_events_client = None
_sns_client = None
_cw_client = None


def _get_events_client():
    global _events_client
    if _events_client is None:
        _events_client = boto3.client("events")
    return _events_client


def _get_sns_client():
    global _sns_client
    if _sns_client is None:
        _sns_client = boto3.client("sns")
    return _sns_client


def _get_cw_client():
    global _cw_client
    if _cw_client is None:
        _cw_client = boto3.client("cloudwatch")
    return _cw_client


def _load_travel_matrix() -> TravelMatrix:
    try:
        payload = load_static_json("travel_matrix.json")
        return TravelMatrix(payload)
    except FileNotFoundError:
        return TravelMatrix.from_file()


def _parse_age_seconds(reported_at: str, now_dt: datetime) -> int:
    if not reported_at:
        return 0
    try:
        dt = datetime.fromisoformat(reported_at.replace("Z", "+00:00"))
        return max(0, int((now_dt - dt).total_seconds()))
    except ValueError:
        return 0


def _publish_aws_telemetry(
    new_version: int,
    pins: list[Pin],
    plan_payload: dict[str, Any],
    matrix_source: str,
) -> None:
    metrics = plan_payload.get("metrics", {})
    # 1. Custom CloudWatch metrics
    try:
        _get_cw_client().put_metric_data(
            Namespace="WarmRoute/Dispatch",
            MetricData=[
                {
                    "MetricName": "SolveMs",
                    "Dimensions": [{"Name": "City", "Value": CITY_ID}],
                    "Value": float(metrics.get("solveMs", 0)),
                    "Unit": "Milliseconds",
                },
                {
                    "MetricName": "UnservedCount",
                    "Dimensions": [{"Name": "City", "Value": CITY_ID}],
                    "Value": float(metrics.get("unservedCount", 0)),
                    "Unit": "Count",
                },
                {
                    "MetricName": "RouteChurn",
                    "Dimensions": [{"Name": "City", "Value": CITY_ID}],
                    "Value": float(metrics.get("routeChurn", 0)),
                    "Unit": "Count",
                },
                {
                    "MetricName": "ActivePins",
                    "Dimensions": [{"Name": "City", "Value": CITY_ID}],
                    "Value": float(len(pins)),
                    "Unit": "Count",
                },
            ],
        )
    except (BotoCoreError, ClientError):
        pass

    # 2. EventBridge event to trigger BriefingFunction asynchronously
    if EVENT_BUS_NAME:
        try:
            _get_events_client().put_events(
                Entries=[
                    {
                        "Source": "warmroute.solver",
                        "DetailType": "WarmRoutePlanUpdated",
                        "EventBusName": EVENT_BUS_NAME,
                        "Detail": json.dumps(
                            {
                                "cityId": CITY_ID,
                                "planVersion": new_version,
                                "solveMs": metrics.get("solveMs", 0),
                                "unservedCount": metrics.get("unservedCount", 0),
                                "matrixSource": matrix_source,
                            }
                        ),
                    }
                ]
            )
        except (BotoCoreError, ClientError):
            pass

    # 3. SNS Alert if unserved pins or new critical urgency-3 pins present
    if ALERT_TOPIC_ARN and (
        metrics.get("unservedCount", 0) > 0
        or any(p.urgency == 3 and p.status == "OPEN" for p in pins)
    ):
        try:
            crit_count = sum(1 for p in pins if p.urgency == 3 and p.status == "OPEN")
            _get_sns_client().publish(
                TopicArn=ALERT_TOPIC_ARN,
                Subject=f"WarmRoute {CITY_ID.upper()} Plan v{new_version} Alert",
                Message=(
                    f"Plan v{new_version} computed in {metrics.get('solveMs', 0)} ms. "
                    f"Critical open pins: {crit_count}. "
                    f"Unserved pins: {metrics.get('unservedCount', 0)}."
                ),
            )
        except (BotoCoreError, ClientError):
            pass


def run_solve_for_city(table=None, city_id: str | None = None) -> dict[str, Any]:
    """Load city state from DynamoDB, solve PDP, conditionally store new PLAN, emit events."""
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
    static_shelters = {s["id"]: s for s in load_static_json("shelters.json")}
    matrix = _load_travel_matrix()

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
                        needs=tuple(str(n) for n in item.get("needs", [])),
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
            sid = str(item.get("id", sk.removeprefix("SHELTER#")))
            raw_tags = item.get("tags") or static_shelters.get(sid, {}).get("tags") or ["general"]
            shelters.append(
                Shelter(
                    id=sid,
                    name=str(item.get("name", "")),
                    lat=float(item.get("lat", 28.6358)),
                    lng=float(item.get("lng", 77.2245)),
                    beds_free=int(item.get("bedsFree", 0)),
                    beds_total=int(item.get("bedsTotal", 0)),
                    open_until=str(item.get("openUntil", "")),
                    tags=tuple(str(t) for t in raw_tags),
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
        travel_matrix=matrix,
    )
    plan_result.explanations = generate_explanations(
        prev_plan,
        plan_result,
        pins,
        vehicles,
        reference_time=now_dt,
        travel_matrix=matrix,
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

    if EVENT_BUS_NAME or ALERT_TOPIC_ARN:
        _publish_aws_telemetry(new_version, pins, plan_payload, matrix.source)

    return from_dynamodb(plan_item)


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Lambda entrypoint invoked by DynamoDB Stream event source mapping."""
    records = event.get("Records") or []
    if not records:
        return {"processed": 0}

    result = run_solve_for_city()
    return {"processed": len(records), "planVersion": result.get("version")}
