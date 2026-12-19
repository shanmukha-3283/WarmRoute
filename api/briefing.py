"""Driver crew briefs & end-of-night coordinator report Lambda (HTTP + EventBridge)."""

from __future__ import annotations

import json
import os
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, Field, ValidationError

from api.common import (
    CITY_ID,
    DATA_BUCKET,
    TABLE_NAME,
    city_pk,
    ensure_city_initialized,
    from_dynamodb,
    get_table,
    json_response,
    load_city_items,
    load_hotspots_map,
    load_static_json,
    now_iso,
    to_dynamodb_num,
)

BEDROCK_REGION = os.environ.get("BEDROCK_REGION", os.environ.get("AWS_REGION", "us-east-1"))
BEDROCK_MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "us.amazon.nova-lite-v1:0")
EVENT_BUS_NAME = os.environ.get("EVENT_BUS_NAME", "")
ALERT_TOPIC_ARN = os.environ.get("ALERT_TOPIC_ARN", "")
DLQ_NAME = os.environ.get("SOLVER_DLQ_NAME", "")


class DriverBrief(BaseModel):
    """Schema-validated short driver brief (<= 40 words)."""

    vehicleId: str
    text: str = Field(min_length=5, max_length=260)


class NightReport(BaseModel):
    """Schema-validated coordinator end-of-night summary."""

    summary: str = Field(min_length=10, max_length=800)


def _templated_driver_brief(
    route: dict[str, Any],
    vehicle_name: str,
    hotspots: dict[str, dict[str, Any]],
    shelters: dict[str, dict[str, Any]] | None = None,
) -> DriverBrief:
    stops = route.get("stops", [])
    if not stops:
        return DriverBrief(
            vehicleId=route["vehicleId"],
            text=f"{vehicle_name}: standby at current position. No stops assigned.",
        )
    first = stops[0]
    if first["type"] == "pickup":
        loc = hotspots.get(first.get("hotspotId", ""), {}).get("name", first.get("hotspotId"))
    else:
        sid = first.get("shelterId", "shelter")
        loc = (shelters or {}).get(sid, {}).get("name", sid)
    text = (
        f"{vehicle_name}: {len(stops)} stops queued ({route.get('totalMinutes', 0)} min total). "
        f"Next {first['type']} at {loc} in {first['etaMinutes']} min."
    )
    words = text.split()
    return DriverBrief(vehicleId=route["vehicleId"], text=" ".join(words[:40]))


def _templated_night_summary(
    pins: list[dict[str, Any]],
    plan: dict[str, Any] | None,
) -> NightReport:
    total_pins = len(pins)
    delivered = sum(1 for p in pins if p.get("status") == "DELIVERED")
    picked_up = sum(1 for p in pins if p.get("status") == "PICKED_UP")
    unserved = len((plan or {}).get("unserved", []))
    total_people = sum(int(p.get("headcount", 0)) for p in pins)
    solve_ms = int((plan or {}).get("metrics", {}).get("solveMs", 0))
    return NightReport(
        summary=(
            f"Night summary: {total_pins} pins logged ({total_people} people), "
            f"{delivered} delivered, {picked_up} onboard, {unserved} unserved in current plan "
            f"(latest OR-Tools solve {solve_ms} ms)."
        )
    )


def generate_driver_brief(
    route: dict[str, Any],
    vehicle_name: str,
    hotspots: dict[str, dict[str, Any]],
    bedrock_client: Any | None = None,
    shelters: dict[str, dict[str, Any]] | None = None,
) -> DriverBrief:
    """Produce a <=40 word driver brief via Bedrock Converse, with templated fallback."""
    fallback = _templated_driver_brief(route, vehicle_name, hotspots, shelters)
    if bedrock_client is None:
        return fallback

    stops = route.get("stops", [])
    if not stops:
        return fallback

    prompt = (
        f"Write a calm operational radio brief (max 35 words) for {vehicle_name}. "
        f"Stops JSON: {json.dumps(stops[:4])}"
    )
    try:
        resp = bedrock_client.converse(
            modelId=BEDROCK_MODEL_ID,
            messages=[{"role": "user", "content": [{"text": prompt}]}],
            inferenceConfig={"maxTokens": 96, "temperature": 0.2},
        )
        text = (
            resp.get("output", {})
            .get("message", {})
            .get("content", [{}])[0]
            .get("text", "")
            .strip()
        )
        if len(text.split()) > 40:
            text = " ".join(text.split()[:40])
        return DriverBrief.model_validate({"vehicleId": route["vehicleId"], "text": text})
    except (BotoCoreError, ClientError, ValidationError, IndexError, KeyError):
        return fallback


def generate_night_summary(
    pins: list[dict[str, Any]],
    plan: dict[str, Any] | None,
    bedrock_client: Any | None = None,
) -> NightReport:
    """Generate coordinator end-of-night report using only table counts, with fallback."""
    fallback = _templated_night_summary(pins, plan)
    if bedrock_client is None:
        return fallback

    stats = {
        "totalPins": len(pins),
        "deliveredPins": sum(1 for p in pins if p.get("status") == "DELIVERED"),
        "openPins": sum(1 for p in pins if p.get("status") in ("OPEN", "ASSIGNED")),
        "totalPeople": sum(int(p.get("headcount", 0)) for p in pins),
        "unservedCount": len((plan or {}).get("unserved", [])),
    }
    try:
        resp = bedrock_client.converse(
            modelId=BEDROCK_MODEL_ID,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "text": (
                                "Summarize this NGO cold-wave shift in 2 short sentences "
                                f"using only these numbers: {json.dumps(stats)}"
                            )
                        }
                    ],
                }
            ],
            inferenceConfig={"maxTokens": 160, "temperature": 0.2},
        )
        text = (
            resp.get("output", {})
            .get("message", {})
            .get("content", [{}])[0]
            .get("text", "")
            .strip()
        )
        return NightReport.model_validate({"summary": text})
    except (BotoCoreError, ClientError, ValidationError, IndexError, KeyError):
        return fallback


def _dlq_depth() -> int | None:
    """Query approximate SQS DLQ depth when running on AWS; None locally or without permission."""
    if not DLQ_NAME or DLQ_NAME == "disabled":
        return None
    try:
        sqs = boto3.client("sqs", region_name=BEDROCK_REGION)
        url = sqs.get_queue_url(QueueName=DLQ_NAME)["QueueUrl"]
        attrs = sqs.get_queue_attributes(
            QueueUrl=url, AttributeNames=["ApproximateNumberOfMessages"]
        )["Attributes"]
        return int(attrs.get("ApproximateNumberOfMessages", 0))
    except (BotoCoreError, ClientError, KeyError, ValueError):
        return None


def _matrix_source() -> str:
    try:
        data = load_static_json("travel_matrix.json")
        return str(data.get("source", "haversine_fallback"))
    except FileNotFoundError:
        return "haversine_fallback"


def build_briefing_payload(table=None, use_bedrock: bool = False) -> dict[str, Any]:
    """Compute and persist BRIEFING#LATEST from live DynamoDB state."""
    from datetime import datetime, timedelta, timezone
    from solver.travel import traffic_multiplier_for_hour

    tbl = table or get_table()
    ensure_city_initialized(tbl)
    items = load_city_items(tbl)
    hotspots = load_hotspots_map()

    pins = [from_dynamodb(i) for i in items if str(i.get("sk", "")).startswith("PIN#")]
    vehicles = {i["id"]: i for i in items if str(i.get("sk", "")).startswith("VEH#")}
    shelters = {i["id"]: i for i in items if str(i.get("sk", "")).startswith("SHELTER#")}
    plan = next((i for i in items if i.get("sk") == "PLAN"), None)
    plan_version = int((plan or {}).get("version", 0))
    ist_hour = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).hour

    client = None
    if use_bedrock:
        client = boto3.client(
            "bedrock-runtime",
            region_name=BEDROCK_REGION,
            config=Config(connect_timeout=2, read_timeout=5, retries={"max_attempts": 1}),
        )

    briefs = []
    for route in (plan or {}).get("routes", []):
        vname = vehicles.get(route["vehicleId"], {}).get("name", route["vehicleId"])
        briefs.append(
            generate_driver_brief(route, vname, hotspots, client, shelters).model_dump()
        )

    summary = generate_night_summary(pins, plan, client).model_dump()
    payload = {
        "briefs": briefs,
        "nightReport": summary,
        "planVersion": plan_version,
        "updatedAt": now_iso(),
        "awsTelemetry": {
            "tableName": TABLE_NAME,
            "dataBucket": DATA_BUCKET or "local",
            "travelMatrixSource": _matrix_source(),
            "eventBus": EVENT_BUS_NAME or "disabled",
            "alertTopicConfigured": bool(ALERT_TOPIC_ARN),
            "solverDlq": DLQ_NAME or "disabled",
            "dlqDepth": _dlq_depth(),
            "trafficMultiplier": traffic_multiplier_for_hour(ist_hour),
            "cloudWatchNamespace": "WarmRoute/Dispatch",
            "bedrockModelId": BEDROCK_MODEL_ID,
            "bedrockStatus": "fallback_free_plan_blocked",
            "replanMetrics": {
                "solveMs": int((plan or {}).get("metrics", {}).get("solveMs", 0)),
                "routeChurn": int((plan or {}).get("metrics", {}).get("routeChurn", 0)),
                "unservedCount": int((plan or {}).get("metrics", {}).get("unservedCount", 0)),
            },
        },
    }
    db_item = json.loads(json.dumps(payload), parse_float=to_dynamodb_num)
    tbl.put_item(
        Item={
            "pk": city_pk(CITY_ID),
            "sk": "BRIEFING#LATEST",
            **db_item,
        }
    )
    return payload


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Handle both EventBridge WarmRoutePlanUpdated events and HTTP GET /briefing."""
    is_eventbridge = event.get("source") == "warmroute.solver"
    table = get_table()

    if is_eventbridge:
        payload = build_briefing_payload(table=table, use_bedrock=False)
        return {"ok": True, "planVersion": payload["planVersion"]}

    # HTTP API request: return persisted briefing if up to date, else rebuild
    ensure_city_initialized(table)
    pk = city_pk(CITY_ID)
    plan_item = table.get_item(Key={"pk": pk, "sk": "PLAN"}).get("Item")
    current_version = int((plan_item or {}).get("version", 0))
    cached = table.get_item(Key={"pk": pk, "sk": "BRIEFING#LATEST"}).get("Item")
    if cached and int(cached.get("planVersion", -1)) == current_version:
        clean = {k: v for k, v in from_dynamodb(cached).items() if k not in ("pk", "sk")}
        tel = dict(clean.get("awsTelemetry", {}))
        if "bedrockStatus" in tel and "trafficMultiplier" in tel:
            tel["dlqDepth"] = _dlq_depth()
            clean["awsTelemetry"] = tel
            return json_response(200, clean)

    payload = build_briefing_payload(table=table, use_bedrock=False)
    return json_response(200, payload)
